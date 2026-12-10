# pending-0233 - forecast-job-autoscaling

Type: chore
Branch: chore/0233-forecast-job-autoscaling
Status: Pending measurements from the [0231d replay pilot](0231-mu-v2/pending-0231d-v2-backfill-and-rollout.md)

## Goal

* Decide whether recurring ERCOT Congestion Explorer replays justify an on-demand Hetzner worker in the existing K3s cluster.

## Context

* Forecast replays need enough RAM and spill space at peak. A temporary K3s agent can run the 0231d pilot and backfill if the shared node is too tight.

* The existing `compute-runs` claim uses `local-path` and ties jobs that mount it to its host node. Forecast results still need durable space in Postgres. [Compute PVC](../ops/deploy/base/compute/runs-pvc.yml)

## Approach

* Use the 0231d pilot to record peak memory, scratch usage, Postgres growth, and wall time. Use those measurements and expected replay frequency to compare a manually created worker with autoscaling.

* If autoscaling looks worthwhile, test the upstream Cluster Autoscaler as a manifest-based add-on with a dedicated Hetzner worker pool that scales from zero to one. Use a label and taint to reserve it for ERCOT Congestion Explorer batch jobs. [Hetzner provider](https://github.com/kubernetes/autoscaler/blob/master/cluster-autoscaler/cloudprovider/hetzner/README.md)

* Give the test job disk-backed scratch, use non-promoting writes to the existing Postgres service, and check that a job can start from zero and that the VM is deleted after completion. Record startup latency and billed time.

## Scope control

* Plan 0231d can proceed with a manual worker. Keep the investigation focused on replay jobs. Evaluate scheduled H1/H2 migration separately if they need isolation and worker startup fits the publication window.

## Acceptance

* [ ] Record whether to keep manual workers or adopt autoscaling, with the pilot measurements behind the decision.

* [ ] If testing autoscaling, verify that the job lands on the dedicated worker, persists results without promotion, and the pool returns to zero with the VM deleted.
