import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { addVersion, recipeOf, type Recipe } from "./lab-images.js";
import { type Fetcher, parseRef, pinnedBases, tagNow, withDigest } from "./registry.js";

/**
 * A monthly offer of newer bases for the platform's lab images (ADR 0017; step S5 of the plan "Images und
 * Sicherheitswache", decision E4: an offer in the console, no mail). Once a month, and when someone asks, the console
 * looks at each image's newest version: does the base its FROM line pins by digest have a newer build under the same
 * tag, at least a week old? Then Lab → Images offers it, marked where the security watch has an open finding for the
 * image. Taking it makes a new version; nodes build it only when someone assigns it, and running courses keep theirs.
 */

/** A look is due this long after the last one; one that failed is tried again after a day. */
const EVERY_DAYS = 30;
/** A newer build counts once it is this old: a broken release is usually replaced within days. */
const SETTLE_DAYS = 7;
/** A look that went unanswered this long counts as lost. */
const LEASE_MINUTES = 60;

export interface CheckCounts {
  images: number;
  bases: number;
  offers: number;
  failed: number;
}

/** One look's tools and tallies. */
interface Look {
  db: Db;
  fetch: Fetcher;
  now: Date;
  counts: CheckCounts;
  errors: string[];
}

/** Claims the one row; null when a look runs or isn't due (unless forced). */
async function claim(db: Db, force: boolean): Promise<boolean> {
  const [row] = await db.admin<{ id: boolean }[]>`
    update admin.lab_base_check set started_at = now(), finished_at = null, error = null
    where id
      and not coalesce(finished_at is null and started_at > now() - make_interval(mins => ${LEASE_MINUTES}), false)
      and (${force}::boolean
        or finished_at is null
        or (error is null and finished_at < now() - make_interval(days => ${EVERY_DAYS}))
        or (error is not null and finished_at < now() - interval '1 day'))
    returning id`;
  return !!row;
}

/** One pinned base of an image's newest version: an offer when its tag has a settled newer build. True when it has. */
async function lookAtBase(
  { db, fetch, now }: Look,
  image: { imageId: string; number: number },
  current: string,
): Promise<boolean> {
  const ref = parseRef(current);
  const found = ref && (await tagNow(fetch, ref));
  if (!found || found.digest === ref?.digest) return false;
  if (found.builtAt.getTime() > now.getTime() - SETTLE_DAYS * 86_400_000) return false;
  await db.admin`
    insert into admin.lab_base_offers (image_id, version_number, current_ref, offered_ref, built_at)
    values (${image.imageId}, ${image.number}, ${current}, ${withDigest(current, found.digest)}, ${found.builtAt})
    on conflict (image_id, current_ref) do update set version_number = excluded.version_number,
      offered_ref = excluded.offered_ref, built_at = excluded.built_at,
      found_at = case when admin.lab_base_offers.offered_ref = excluded.offered_ref
        then admin.lab_base_offers.found_at else now() end
    where admin.lab_base_offers.taken_at is null`;
  return true;
}

/** One image's newest version: each pinned base looked at; offers for bases it no longer pins go. */
async function lookAtImage(look: Look, image: { imageId: string; number: number; recipe: Recipe }) {
  const { db, counts, errors } = look;
  counts.images++;
  const bases = pinnedBases(Buffer.from(image.recipe.files.Dockerfile ?? "", "base64").toString("utf8"));
  for (const current of bases) {
    counts.bases++;
    try {
      if (await lookAtBase(look, image, current)) counts.offers++;
    } catch (err) {
      counts.failed++;
      errors.push(`${current}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Offers for bases the newest version no longer pins (taken, or changed by hand) go.
  await db.admin`
    delete from admin.lab_base_offers where image_id = ${image.imageId} and taken_at is null
      and not (current_ref = any(${bases}::text[]))`;
}

/** Looks at every image's newest version and keeps an offer for each base with a settled newer build. */
export async function checkBases(
  db: Db,
  fetch: Fetcher,
  { force = false, now = new Date() } = {},
): Promise<{ ran: boolean; counts?: CheckCounts }> {
  if (!(await claim(db, force))) return { ran: false };
  const counts: CheckCounts = { images: 0, bases: 0, offers: 0, failed: 0 };
  const errors: string[] = [];
  try {
    const newest = await db.admin<{ imageId: string; number: number; recipe: Recipe }[]>`
      select distinct on (v.image_id) v.image_id, v.number, v.recipe
      from platform.lab_image_versions v join platform.lab_images i on i.id = v.image_id
      where i.tenant_id is null and i.archived_at is null
      order by v.image_id, v.number desc`;
    const look: Look = { db, fetch, now, counts, errors };
    for (const image of newest) await lookAtImage(look, image);
  } finally {
    const error = counts.failed && counts.failed === counts.bases ? errors.join("; ").slice(0, 2000) : null;
    await db.admin`
      update admin.lab_base_check set finished_at = now(), error = ${error}, counts = ${JSON.stringify(counts)}::text::jsonb
      where id`;
  }
  return { ran: true, counts };
}

/** Looks every hour whether a look is due. Returns its stop. */
export function startBaseOffers(
  db: Db,
  fetch: Fetcher,
  log: FastifyBaseLogger,
  everyMs = 3_600_000,
  firstMs = 300_000,
) {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    running ??= checkBases(db, fetch)
      .then((r) => r.ran && log.info({ counts: r.counts }, "lab image bases looked at"))
      .catch((err: unknown) => log.warn({ err: err instanceof Error ? err.message : String(err) }, "lab bases failed"))
      .finally(() => (running = null));
  };
  const first = setTimeout(tick, firstMs);
  first.unref();
  const every = setInterval(tick, everyMs);
  every.unref();
  return async () => {
    clearTimeout(first);
    clearInterval(every);
    await running;
  };
}

/** The open offers and the last look, for the page. */
async function offersView(db: Db) {
  const [check] = await db.admin<
    { startedAt: Date | null; finishedAt: Date | null; error: string | null; counts: Partial<CheckCounts> }[]
  >`select started_at, finished_at, error, counts from admin.lab_base_check where id`;
  const offers = await db.admin<
    {
      imageId: string;
      key: string;
      versionNumber: number;
      currentRef: string;
      offeredRef: string;
      builtAt: Date;
      foundAt: Date;
      security: boolean;
    }[]
  >`
    select o.image_id, i.key, o.version_number, o.current_ref, o.offered_ref, o.built_at, o.found_at,
      exists (select 1 from admin.security_findings f join platform.lab_image_versions v on v.id = f.version_id
        where v.image_id = o.image_id and f.resolved_at is null and f.severity in ('high', 'critical')) as security
    from admin.lab_base_offers o join platform.lab_images i on i.id = o.image_id
    where o.taken_at is null and i.archived_at is null
    order by i.key, o.current_ref`;
  return {
    check: {
      startedAt: check?.startedAt?.toISOString() ?? null,
      finishedAt: check?.finishedAt?.toISOString() ?? null,
      error: check?.error ?? null,
      counts: check?.counts ?? {},
    },
    offers: offers.map((o) => ({ ...o, builtAt: o.builtAt.toISOString(), foundAt: o.foundAt.toISOString() })),
  };
}

const read = { preHandler: guard("labImages", "read") };
const write = { preHandler: guard("labImages", "write") };

function staffOf(req: FastifyRequest): string {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff.id;
}

export function baseOfferRoutes(
  app: FastifyInstance,
  db: Db,
  config: Config,
  fetch: Fetcher = (url, init) => globalThis.fetch(url, init),
) {
  const auth = new Auth(db.admin, config);

  app.get("/api/lab/base-offers", read, async () => offersView(db));

  // A look now, also before the month is up.
  app.post("/api/lab/base-offers/check", write, async (req) => {
    const staff = staffOf(req);
    const r = await checkBases(db, fetch, { force: true });
    if (!r.ran) throw new AuthError(409, "lab_bases_running", "a look at the bases runs already");
    await auth.audit(staff, "lab_bases_checked", { ...r.counts }, req.ip);
    return offersView(db);
  });

  // An offer taken: a new version of the image whose FROM line names the newer build.
  app.post<{ Params: { id: string } }>("/api/lab/images/:id/take-base", write, async (req, reply) => {
    const staff = staffOf(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { currentRef } = z
      .object({ currentRef: z.string().max(300) })
      .strict()
      .parse(req.body);
    const [offer] = await db.admin<{ offeredRef: string }[]>`
      select offered_ref from admin.lab_base_offers where image_id = ${id} and current_ref = ${currentRef} and taken_at is null`;
    if (!offer) throw new AuthError(404, "not_found", "no such offer");
    const [v] = await db.core<{ recipe: Recipe }[]>`
      select v.recipe from lab_image_versions v join lab_images i on i.id = v.image_id
      where i.id = ${id} and i.tenant_id is null and i.archived_at is null order by v.number desc limit 1`;
    const dockerfile = Buffer.from(v?.recipe.files.Dockerfile ?? "", "base64").toString("utf8");
    if (!v || !pinnedBases(dockerfile).includes(currentRef))
      throw new AuthError(409, "lab_base_offer_stale", "the image's newest version no longer builds on that base");
    const files = Object.entries(v.recipe.files).map(([path, base64]) =>
      path === "Dockerfile" ? { path, text: dockerfile.split(currentRef).join(offer.offeredRef) } : { path, base64 },
    );
    const number = await addVersion(db.core, id, recipeOf({ files, smoke: v.recipe.smoke }), staff);
    await db.admin`
      update admin.lab_base_offers set taken_at = now(), taken_by = ${staff}, taken_number = ${number}
      where image_id = ${id} and current_ref = ${currentRef}`;
    await auth.audit(staff, "lab_image_version", { id, number, base: offer.offeredRef }, req.ip);
    return reply.code(201).send({ number, ...(await offersView(db)) });
  });
}
