# per-user-git + on-demand-container architecture

## why

- hard isolation ⇢ each human owns a repo; no cross-tenant i/o, no shared db rows to leak  
- zero idle ram: repos rest as cold files; containers exist only while the human is clicking  
- built-in audit trail: `git log` doubles as accounting history  
- ops austerity: edge nodes can be nuked and recloned from the canonical git server rn

## core pieces

| layer | role | notes |
|---|---|---|
| **origin server** | bare repos, authoritative | maybe on zfs, snapshots = backups |
| **edge node** | serves ui / llm | stateless; clones/fetches user repo on demand |
| **container pool** | short-lived per active user | warm pool of ~100; lru eviction |
| **repo format** | json blobs, ledger files, k-graph slices | small, compressible, grep-friendly |

## git optimizations

1. **reference/alternates**  
   one shared object store; user clones only `.git/objects/info/alternates` pointer → massive dedup.
2. **multi-pack-index + bitmaps**  
   precompute; slashes clone/fetch time when packs pile up.
3. **partial clone --filter=blob:none**  
   hydrate old blobs lazily; first checkout ~150 kib.
4. **nightly incremental gc**  
   keeps pack churn invisible to users.
5. **filesystem choices**  
   btrfs + zstd:1 or zfs; copy-on-write and inline dedup handle inode spam gracefully.

## resource sketch (10 k users)

| metric | git-per-user | postgres multi-tenant |
|---|---|---|
| idle ram | ≈0 | -150 mib daemon |
| cold disk | 4 kib repo shell + payload | similar, but wal adds overhead |
| active cpu per txn | sha256 + zlib ≈0.5 ms | b-tree insert ≈0.2 ms |
| spawn latency | container 100–200 ms + local clone 20 ms | n/a (daemon live) |
| concurrency | single writer, trivial | mvcc |
| ad-hoc query | grep lol | sql ☑︎ |

## latency realities

- json parse 50 kib ⇒ <1 ms  
- git commit head update ⇒ <50 ms  
- llm call ⇒ **100× slower**, so storage latency is background radiation

## failure & recovery

1. edge node dies → launch new box, `git clone --mirror origin`, good.  
2. container crashes mid-commit → either commit wrote or it didn’t; repo remains coherent.  
3. origin corruption → rely on zfs snapshots or send-receive to cold storage; no extra backup tier.

## security & isolation

- namespace + cgroup per container ⇒ can’t peek at neighbor  
- file permissions enforced by mount; repo path is the boundary  
- no shared sql, so injection class disappears

## limitations / gotchas

- inode explosion still real; keep an eye on fsck times  
- concurrent tabs by same user can race; solve with `flock` or single-container semaphore  
- if someday you *do* need cross-user analytics, you’ll reinvent a side-index (or cave and stream to clickhouse)  
- large binaries require git-lfs or a write-blocklist, else nightly gc turns to molasses

## recommendations

1. cache repos in ram (page-cache) not containers; keep a hot container pool ≤1 % active users.  
2. enable `core.fsyncobjectfiles=true` for durability parity with wal.  
3. treat repo size budget as part of product policy; forbid megabyte emojis.  
4. ship an mvp with this layout and instrument cold-start p95; you can always slide to postgres if life gets relational.  

**net-net**: for ledger-style workloads with strict tenant isolation and negligible ad-hoc querying appetite, per-user git is CHEAP, SIMPLE, and EXTREMELY AUDITABLE. postgres is elegance you don’t need—save it for your next multiverse-spanning saas.