"""Twice-daily checks for production forecasts, grading, and the SF map."""
import csv
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
import argparse
import logging
from math import isfinite
import os
from zoneinfo import ZoneInfo

import pandas as pd
import requests

from ops.monitoring.email_helper import send_email
from ops.monitoring.preflight import expected_hours

CENTRAL = ZoneInfo('America/Chicago')
FORECAST_RUN_ID = 'mu-all-v1'
GRADE_SOURCES = (
    'scoreboard_model_served_nodal',
    'scoreboard_persistence_prior_day_nodal',
    'scoreboard_oracle_settled_mu_nodal',
)


@dataclass(frozen=True)
class Schedule:
    at: time
    runtime_minutes: int
    forecast_horizon: int | None = None
    weekday: int | None = None


SCHEDULES = {
    'ercot-forecast': Schedule(time(17), 30, forecast_horizon=1),
    'ercot-forecast-preview': Schedule(time(20, 30), 30, forecast_horizon=2),
    'ercot-grade': Schedule(time(20, 15), 60),
    'ercot-map-refresh': Schedule(time(18), 60, weekday=6),
}


RUNS_ROOT = Path('/compute/runs')


@dataclass(frozen=True)
class Check:
    stage: str
    status: str
    detail: str


def expected_run(name, now):
    schedule = SCHEDULES[name]
    now = now.astimezone(timezone.utc)
    tick = datetime.combine(now.date(), schedule.at, tzinfo=timezone.utc)
    if tick > now:
        tick -= timedelta(days=1)
    if schedule.weekday is not None:
        tick -= timedelta(days=(tick.weekday() - schedule.weekday) % 7)
    return tick


def owned(resource, kind, name):
    return any(o.get('kind') == kind and o.get('name') == name
               for o in resource.get('metadata', {}).get('ownerReferences', []))


def instant(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def inspect_run(name, tick, now, jobs, pods, suspended):
    # Allow the scheduled run its full runtime before checking it.
    if now < tick + timedelta(minutes=SCHEDULES[name].runtime_minutes):
        return [], None

    # Match the scheduled run by CronJob owner and scheduled time.
    matches = []
    for job in jobs:
        if not owned(job, 'CronJob', name):
            continue
        meta = job['metadata']
        scheduled = meta.get('annotations', {}).get('batch.kubernetes.io/cronjob-scheduled-timestamp')
        # Older Kubernetes versions omit the scheduled timestamp annotation.
        when = instant(scheduled or meta['creationTimestamp'])
        if when == tick or (not scheduled and tick <= when < tick + timedelta(minutes=5)):
            matches.append(job)
    if not matches:
        return ([] if suspended else ['missing scheduled run']), None

    # Read completion and failure conditions from the matching Job.
    job = max(matches, key=lambda j: j['metadata']['creationTimestamp'])
    status = job.get('status', {})
    problems = []
    complete = any(c['type'] == 'Complete' and c['status'] == 'True'
                   for c in status.get('conditions', []))
    for condition in status.get('conditions', []):
        if condition['type'] in ('Failed', 'FailureTarget') and condition['status'] == 'True':
            problems.append('failed Job: ' + condition.get('reason', 'unknown') + ' ' + condition.get('message', ''))

    # Include container OOMs, even when Kubernetes retried the container.
    for pod in pods:
        if not owned(pod, 'Job', job['metadata']['name']):
            continue
        for container in pod.get('status', {}).get('containerStatuses', []) + pod.get('status', {}).get('initContainerStatuses', []):
            for state in ('state', 'lastState'):
                terminated = container.get(state, {}).get('terminated', {})
                if terminated.get('reason') == 'OOMKilled':
                    problems.append('OOMKilled: ' + container['name'])

    # An unfinished run beyond its allowance is overdue.
    if not complete and not problems:
        problems.append('run past deadline')
    return list(dict.fromkeys(problems)), job if complete else None


def forecast_output(conn, tick, horizon, run_id):
    day = tick.astimezone(CENTRAL).date() + timedelta(days=horizon)
    with conn.cursor() as cur:
        cur.execute('SELECT DISTINCT ts FROM forecast_nodal WHERE run_id=%s AND delivery_date=%s AND horizon=%s',
                    (run_id, day, horizon))
        present = {pd.Timestamp(row[0]) for row in cur.fetchall()}
        hours = expected_hours(day)
        missing = [h.isoformat() for h in hours if h not in present]
        cur.execute('SELECT 1 FROM forecast_sf_artifact WHERE run_id=%s AND delivery_date=%s AND horizon=%s',
                    (run_id, day, horizon))
        artifact = cur.fetchone()
    return [
        Check('forecast hours', 'FAIL' if missing else 'PASS',
              f'{day} missing hours: {", ".join(missing)}' if missing else f'{day}, {len(hours)} hours'),
        Check('forecast SF artifact', 'PASS' if artifact else 'FAIL',
              f'{day}' if artifact else f'{day} missing SF artifact'),
    ]


def grade_output(conn, tick, run_id):
    day = tick.astimezone(CENTRAL).date() + timedelta(days=1)
    with conn.cursor() as cur:
        cur.execute(
            'SELECT horizon, source FROM scoreboard_daily WHERE run_id=%s AND delivery_date=%s '
            'AND horizon IN (1, 2) AND source=ANY(%s)',
            (run_id, day, list(GRADE_SOURCES)),
        )
        present = set(cur.fetchall())

    checks = []
    for horizon, label in ((1, 'Final'), (2, 'Preview')):
        missing = [source for source in GRADE_SOURCES if (horizon, source) not in present]
        detail = f'{day} ({run_id}, horizon={horizon})'
        if missing:
            detail += f' missing {", ".join(missing)}'
        checks.append(Check(f'{label} grade', 'FAIL' if missing else 'PASS', detail))
    return checks


def grade_run_id(cron):
    if cron is None:
        return FORECAST_RUN_ID
    pod_spec = cron['spec']['jobTemplate']['spec']['template']['spec']
    args = next((c.get('args', []) for c in pod_spec['containers'] if c['name'] == 'grade'), [])
    return next((value for flag, value in zip(args, args[1:]) if flag == '--run-id'), None)


def evaluation_csv(path, score_start, score_end):
    stage = 'SF evaluation CSV'
    try:
        with path.open(newline='') as file:
            rows = csv.DictReader(file)
            if not {'score_start', 'score_end'} <= set(rows.fieldnames or ()):
                return Check(stage, 'FAIL', f'{path} missing score date columns')
            for row in rows:
                if (pd.Timestamp(row['score_start']), pd.Timestamp(row['score_end'])) == (score_start, score_end):
                    return Check(stage, 'PASS', f'{path}, week ending {score_end.date()}')
    except (OSError, ValueError, csv.Error):
        return Check(stage, 'FAIL', f'cannot read {path}')
    return Check(stage, 'FAIL', f'{path} missing week ending {score_end.date()}')


def sf_output(conn, tick):
    from compute.inputs.dam import panel_bounds
    from compute.sf_map.config import WINDOW_DAYS, REFIT_DAYS
    from compute.sf_map.storage.maps import MAP_RUN_ID
    # Mirror weekly_map's fixed grid, excluding its trailing partial week.
    start = pd.Timestamp('2024-12-25')
    end = pd.Timestamp(tick.date()) + pd.Timedelta(days=1)
    bounds = panel_bounds(conn, start - pd.Timedelta(days=WINDOW_DAYS), end)
    if bounds is None:
        return [Check('SF window', 'FAIL', 'SF panel clock is empty')]
    first, last = (pd.Timestamp(v).normalize() for v in bounds)
    grid = pd.date_range(first, last, freq=pd.Timedelta(days=REFIT_DAYS), inclusive='left')
    complete = [v + pd.Timedelta(days=REFIT_DAYS) for v in grid
                if v + pd.Timedelta(days=REFIT_DAYS) <= last + pd.Timedelta(days=1)
                and v + pd.Timedelta(days=REFIT_DAYS) > start.tz_localize(first.tz)]
    if not complete:
        return [Check('SF window', 'FAIL', 'no complete SF window expected from panel clock')]
    window_end = max(complete)
    window_start = window_end - pd.Timedelta(days=WINDOW_DAYS)
    window = f'{MAP_RUN_ID}, window {window_start.date()} through {window_end.date()}'
    with conn.cursor() as cur:
        cur.execute(
            'SELECT m.n_kept, m.score_start, m.score_end, m.sf_oos_r2, m.coverage, '
            '       a.run_id IS NOT NULL, '
            '       (SELECT count(*) FROM constraint_geo g '
            '        WHERE (g.run_id, g.window_start) = (m.run_id, m.window_start)) '
            'FROM sf_window_meta m LEFT JOIN sf_window_artifact a USING (run_id, window_start) '
            'WHERE m.run_id=%s AND m.window_start=%s AND m.window_end=%s',
            (MAP_RUN_ID, window_start, window_end),
        )
        row = cur.fetchone()
    if row is None:
        return [
            Check('SF window metadata', 'FAIL', f'{window} missing metadata'),
            Check('SF map artifact', 'SKIP', 'SF window metadata unavailable'),
            Check('SF geography', 'SKIP', 'SF window metadata unavailable'),
            Check('SF evaluation metrics', 'SKIP', 'SF window metadata unavailable'),
            Check('SF evaluation CSV', 'SKIP', 'SF window metadata unavailable'),
        ]

    constraints, score_start, score_end, oos_r2, coverage, artifact, geo_rows = row
    # Stability may be null when there is too little prior history for a disjoint fit.
    missing_metrics = [name for name, value in (('sf_oos_r2', oos_r2), ('coverage', coverage))
                       if value is None or not isfinite(value)]
    return [
        Check('SF window metadata', 'PASS', window),
        Check('SF map artifact', 'PASS' if artifact else 'FAIL',
              window if artifact else f'{window} missing artifact'),
        Check('SF geography', 'PASS' if geo_rows == constraints else 'FAIL',
              f'{geo_rows}/{constraints} constraints for {window}'),
        Check('SF evaluation metrics', 'FAIL' if missing_metrics else 'PASS',
              f'{window} missing {", ".join(missing_metrics)}' if missing_metrics else window),
        evaluation_csv(RUNS_ROOT / MAP_RUN_ID / 'sf' / 'eval.csv', score_start, score_end),
    ]


def run_checks(conn, name, tick, now, jobs, pods, cron):
    deadline = tick + timedelta(minutes=SCHEDULES[name].runtime_minutes)
    if now < deadline:
        return [Check('schedule', 'WAIT', f'grace period until {deadline.isoformat()}')]

    horizon = SCHEDULES[name].forecast_horizon
    if name == 'ercot-grade':
        run_id = grade_run_id(cron)
        checks = (grade_output(conn, tick, run_id) if run_id else
                  [Check('grade configuration', 'FAIL', 'ercot-grade has no --run-id argument')])
    elif horizon is not None:
        checks = forecast_output(conn, tick, horizon, FORECAST_RUN_ID)
    else:
        checks = sf_output(conn, tick)
    suspended = cron is not None and cron['spec'].get('suspend', False)
    problems, completed = inspect_run(name, tick, now, jobs, pods, suspended)
    if cron is None:
        problems.append('CronJob missing')
    if problems:
        # A complete manual repair still resolves the incident. Keep the original
        # Job failure visible in the log without alerting again for repaired output.
        status = 'FAIL' if any(check.status == 'FAIL' for check in checks) else 'WARN'
        completion = Check('Job completion', status, ', '.join(problems))
    elif completed:
        completion = Check('Job completion', 'PASS', completed['metadata']['name'])
    else:
        completion = Check('Job completion', 'SKIP', 'schedule suspended')
    return [completion, *checks]


def kube_resources():
    root = Path('/var/run/secrets/kubernetes.io/serviceaccount')
    headers = {'Authorization': 'Bearer ' + (root / 'token').read_text().strip()}
    server = 'https://' + os.environ['KUBERNETES_SERVICE_HOST'] + ':' + os.environ.get('KUBERNETES_SERVICE_PORT', '443')
    result = []
    for api, resource in [('apis/batch/v1', 'cronjobs'), ('apis/batch/v1', 'jobs'), ('api/v1', 'pods')]:
        response = requests.get(f'{server}/{api}/namespaces/ercotstress/{resource}',
                                headers=headers, verify=str(root / 'ca.crt'), timeout=30)
        response.raise_for_status()
        result.append(response.json()['items'])
    return result


def main():
    import psycopg
    from shared.settings import settings
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    try:
        # Load one Kubernetes snapshot for this scan.
        cronjobs, jobs, pods = kube_resources()
        now = datetime.now(timezone.utc)
        problems = []
        # Check expected outputs after each run’s allowed runtime.
        with psycopg.connect(settings.pg_dsn) as conn:
            for name in SCHEDULES:
                cron = next((c for c in cronjobs if c['metadata']['name'] == name), None)
                tick = expected_run(name, now)
                for check in run_checks(conn, name, tick, now, jobs, pods, cron):
                    line = f'[{check.status}] {name} {tick.isoformat()} {check.stage} - {check.detail}'
                    print(line)
                    if check.status == 'FAIL':
                        problems.append(line)
        if problems and not args.dry_run:
            body = 'ERCOT Congestion Explorer pipeline check:\n\n' + '\n'.join(problems)
            send_email('ERCOT Congestion Explorer: pipeline problems', body)
        return 1 if problems else 0
    except Exception as exc:
        logging.error('Pipeline monitoring dependency failed (%s)', type(exc).__name__)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
