from datetime import datetime, timedelta, timezone

from unittest.mock import MagicMock

from ops.monitoring import pipeline_watchdog as watchdog
from ops.monitoring.pipeline_watchdog import expected_run, inspect_run

TICK = datetime(2026, 11, 3, 17, tzinfo=timezone.utc)


def job(condition='Complete', name='ercot-forecast', tick=TICK):
    return {'metadata': {'name': 'test', 'creationTimestamp': tick.isoformat(),
                         'ownerReferences': [{'kind': 'CronJob', 'name': name}]},
            'status': {'conditions': [{'type': condition, 'status': 'True', 'reason': 'DeadlineExceeded'}]}}


def inspect(jobs, pods=None, suspended=False, minutes=60):
    return inspect_run('ercot-forecast', TICK, TICK + timedelta(minutes=minutes), jobs, pods or [], suspended)


def test_missing_suspended_and_grace():
    assert inspect([])[0] == ['missing scheduled run']
    assert inspect([], suspended=True)[0] == []
    assert inspect([], minutes=10)[0] == []


def test_failed_and_oom():
    pod = {'metadata': {'ownerReferences': [{'kind': 'Job', 'name': 'test'}]},
           'status': {'containerStatuses': [{'name': 'fit', 'state': {'terminated': {'reason': 'OOMKilled'}}}]}}
    problems, complete = inspect([job('Failed')], [pod])
    assert any('DeadlineExceeded' in p for p in problems)
    assert 'OOMKilled: fit' in problems
    assert complete is None


def test_overdue_and_complete():
    pending = job()
    pending['status'] = {}
    assert inspect([pending])[0] == ['run past deadline']
    assert inspect([job()])[0] == []
    assert inspect([job()])[1] is not None


def test_expected_schedules():
    assert expected_run('ercot-forecast-preview', TICK).day == 2
    assert expected_run('ercot-map-refresh', TICK).day == 1


def test_preview_schedule_keeps_utc_time_across_dst():
    for month in (7, 11):
        tick = datetime(2026, month, 2, 20, 30, tzinfo=timezone.utc)
        assert expected_run('ercot-forecast-preview', tick) == tick
        assert expected_run('ercot-forecast-preview', tick - timedelta(minutes=1)).date() < tick.date()


def test_forecast_reports_each_output():
    conn = MagicMock()
    cur = conn.cursor.return_value.__enter__.return_value
    cur.fetchall.return_value = []
    cur.fetchone.return_value = (1,)
    hours, artifact = watchdog.forecast_output(conn, TICK, 1, 'mu-all-v1')
    assert (hours.stage, hours.status) == ('forecast hours', 'FAIL')
    assert (artifact.stage, artifact.status) == ('forecast SF artifact', 'PASS')


def test_job_failure_remains_visible_after_repair(monkeypatch):
    outputs = [watchdog.Check('forecast hours', 'PASS', '24 hours')]
    monkeypatch.setattr(watchdog, 'forecast_output', lambda *args: outputs)
    cron = {'spec': {}}
    now = TICK + timedelta(hours=1)

    completion, output = watchdog.run_checks(None, 'ercot-forecast', TICK, now, [job('Failed')], [], cron)
    assert completion.status == 'WARN'
    assert 'DeadlineExceeded' in completion.detail
    assert output.status == 'PASS'

    outputs[0] = watchdog.Check('forecast hours', 'FAIL', 'missing output')
    completion, output = watchdog.run_checks(None, 'ercot-forecast', TICK, now, [job('Failed')], [], cron)
    assert (completion.status, output.status) == ('FAIL', 'FAIL')


def test_wait_for_grace_period():
    checks = watchdog.run_checks(None, 'ercot-forecast', TICK, TICK, [], [], {'spec': {}})
    assert [(item.stage, item.status) for item in checks] == [('schedule', 'WAIT')]


def test_grading_deadline_precedes_afternoon_watchdog_year_round():
    for month in (7, 12):
        now = datetime(2026, month, 1, 21, 30, tzinfo=timezone.utc)
        tick = expected_run('ercot-grade', now)
        assert tick == now.replace(hour=20, minute=15)
        deadline = tick + timedelta(minutes=watchdog.SCHEDULES['ercot-grade'].runtime_minutes)
        assert now - deadline == timedelta(minutes=15)


def test_grading_requires_each_source_and_recognizes_repair():
    now = datetime(2026, 12, 9, 1, tzinfo=timezone.utc)
    tick = expected_run('ercot-grade', now)
    cron = {'spec': {'jobTemplate': {'spec': {'template': {'spec': {'containers': [
        {'name': 'grade', 'args': ['--delivery-date', 'tomorrow', '--run-id', 'custom-run', '--to-db']},
    ]}}}}}}
    conn = MagicMock()
    cur = conn.cursor.return_value.__enter__.return_value
    entries = [(horizon, source) for horizon in (1, 2) for source in watchdog.GRADE_SOURCES]
    cur.fetchall.return_value = entries[:-1]  # Missing Preview oracle even though the Job completed.

    completion, final, preview = watchdog.run_checks(
        conn, 'ercot-grade', tick, now, [job(name='ercot-grade', tick=tick)], [], cron,
    )
    assert (completion.status, final.status, preview.status) == ('PASS', 'PASS', 'FAIL')
    assert '2026-12-09' in preview.detail
    assert 'horizon=2' in preview.detail
    assert 'scoreboard_oracle_settled_mu_nodal' in preview.detail
    assert cur.execute.call_args.args[1] == ('custom-run', now.date(), list(watchdog.GRADE_SOURCES))

    cur.fetchall.return_value = entries
    completion, final, preview = watchdog.run_checks(
        conn, 'ercot-grade', tick, now, [job('Failed', 'ercot-grade', tick)], [], cron,
    )
    assert (completion.status, final.status, preview.status) == ('WARN', 'PASS', 'PASS')


def test_map_artifact_does_not_hide_missing_evaluation(monkeypatch, tmp_path):
    from compute.inputs import dam
    from compute.sf_map.storage import maps

    monkeypatch.setattr(maps, 'MAP_RUN_ID', 'map-v1')
    monkeypatch.setattr(watchdog, 'RUNS_ROOT', tmp_path)
    score_start = datetime(2026, 11, 30, tzinfo=timezone.utc)
    score_end = score_start + timedelta(days=7)
    monkeypatch.setattr(dam, 'panel_bounds', lambda *args: (score_start, score_end - timedelta(hours=1)))
    conn = MagicMock()
    cur = conn.cursor.return_value.__enter__.return_value
    cur.fetchone.return_value = (12, score_start, score_end, None, None, True, 12)
    eval_path = tmp_path / 'map-v1' / 'sf' / 'eval.csv'
    eval_path.parent.mkdir(parents=True)
    eval_path.write_text('score_start,score_end\n2026-11-23T00:00:00+00:00,2026-11-30T00:00:00+00:00\n')

    tick = score_end - timedelta(hours=6)
    checks = {item.stage: item for item in watchdog.sf_output(conn, tick)}
    assert {stage: item.status for stage, item in checks.items()} == {
        'SF window metadata': 'PASS',
        'SF map artifact': 'PASS',
        'SF geography': 'PASS',
        'SF evaluation metrics': 'FAIL',
        'SF evaluation CSV': 'FAIL',
    }
    assert 'sf_oos_r2, coverage' in checks['SF evaluation metrics'].detail
    assert '2026-12-07' in checks['SF evaluation CSV'].detail

    cur.fetchone.return_value = (12, score_start, score_end, 0.0, 0.8, True, 12)
    eval_path.write_text(f'score_start,score_end\n{score_start.isoformat()},{score_end.isoformat()}\n')
    assert all(item.status == 'PASS' for item in watchdog.sf_output(conn, tick))
