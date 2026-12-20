import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

import { Button, Panel, SourceNotice, StatusText, ViewHeader } from "@/components/dashboard/dashboard-ui";
import { placesChange } from "@/lib/admin-format";
import { apiFetch, ApiError } from "@/lib/api-session";
import { useAuthUser } from "@/lib/auth-session";
import { allPages } from "@/lib/live-api";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { requestLiveRefresh } from "@/services/live-sync";
import { useVillageStore } from "@/store/village-store";

import type { Role } from "@/lib/auth-adapter";

export const Route = createFileRoute("/admin")({
  head: () => pageHead("/admin", "Administration", "Accounts, access requests, centres, shelters and vans."),
  component: AdminPage,
});

/** Every change here goes to the API; the page shows its answer, never an assumed success. */
type Result = { ok: boolean; text: string } | null;

interface PublicUser {
  sub: string;
  email: string;
  name: string;
  role: Role;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  shelterIds: string[];
  centreIds: string[];
  /** Sent back as expectedVersion, so an edit from a stale screen is refused. */
  version: number;
}

interface Van {
  vehicleId: string;
  label: string;
  status: "AVAILABLE" | "OUT_OF_SERVICE";
  capacitySlots: number;
  freeSlots: number;
  homeCentreId: string | null;
  version: number;
  assignments: { requestId: string; status: string }[];
}

/** Registering a van elsewhere on the page tells the Vans list to reload. */
const VANS_CHANGED = "blanketrun:vans-changed";

interface AccessRequest {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  note?: string;
}

const ROLES: { id: Role; label: string }[] = [
  { id: "VOLUNTEER", label: "Volunteer" },
  { id: "COLLECTION_CENTRE_MANAGER", label: "Collection centre manager" },
  { id: "SHELTER_MANAGER", label: "Shelter manager" },
  { id: "OPERATIONS_VIEWER", label: "Operations viewer" },
  { id: "PLATFORM_ADMIN", label: "Platform administrator" },
];

const field = "tap h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[14px] text-ink";
const slug = (v: string) => /^[A-Za-z0-9_-]{1,64}$/.test(v);

async function send(
  path: string,
  method: string,
  body: Record<string, unknown>,
  success: string | ((res: Record<string, unknown>) => string),
): Promise<Result> {
  try {
    const res = (await apiFetch<Record<string, unknown>>(path, { method, body })) ?? {};
    await requestLiveRefresh();
    return { ok: true, text: typeof success === "string" ? success : success(res) };
  } catch (err) {
    return {
      ok: false,
      text: err instanceof ApiError ? err.message : "Couldn't reach Blanket Run. Nothing was saved.",
    };
  }
}

function Feedback({ result }: { result: Result }) {
  if (!result) return null;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={cn("mt-2 text-[13px] font-medium", result.ok ? "text-ok" : "text-short")}
    >
      {result.text}
    </p>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[13px] text-ink-3">
      {label}
      {children}
    </label>
  );
}

function useAsyncForm(run: () => Promise<Result>) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(await run());
    setBusy(false);
  };
  return { busy, result, setResult, submit };
}

/* ------------------------------------------------------------------------ */

function AccessRequests() {
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRequests(await allPages<AccessRequest>("/v1/access-requests", "requests"));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load requests.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const decide = async (id: string, action: "approve" | "reject") => {
    setBusy(id);
    setResult(
      await send(
        `/v1/access-requests/${encodeURIComponent(id)}/${action}`,
        "POST",
        {},
        action === "approve" ? "Approved. An invitation email is on its way." : "Request rejected.",
      ),
    );
    setBusy(null);
    await load();
  };

  return (
    <Panel id="requests" title="Volunteer access requests" meta={requests ? `${requests.length} waiting` : undefined}>
      {error ? (
        <p role="alert" className="text-[14px] text-short">
          {error}
        </p>
      ) : requests === null ? (
        <p className="py-3 text-[14px] text-ink-3">Loading…</p>
      ) : requests.length === 0 ? (
        <p className="py-3 text-[14px] text-ink-3">No requests waiting.</p>
      ) : (
        <ul className="-my-2 divide-y divide-line">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-ink">{r.name}</p>
                <p className="text-[13px] text-ink-3">
                  {r.email} · {new Date(r.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex gap-1.5">
                <Button variant="primary" disabled={busy !== null} onClick={() => void decide(r.id, "approve")}>
                  Approve as volunteer
                </Button>
                <Button variant="danger" disabled={busy !== null} onClick={() => void decide(r.id, "reject")}>
                  Reject
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Feedback result={result} />
    </Panel>
  );
}

function InviteUser() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("VOLUNTEER");
  const [scope, setScope] = useState<string[]>([]);
  const options = role === "SHELTER_MANAGER" ? shelters : role === "COLLECTION_CENTRE_MANAGER" ? centres : [];
  const form = useAsyncForm(async () => {
    const r = await send(
      "/v1/users",
      "POST",
      {
        email,
        name,
        role,
        shelterIds: role === "SHELTER_MANAGER" ? scope : [],
        centreIds: role === "COLLECTION_CENTRE_MANAGER" ? scope : [],
      },
      `Invited ${email}. They get an email with a temporary password.`,
    );
    if (r?.ok) {
      setEmail("");
      setName("");
      setScope([]);
    }
    return r;
  });
  return (
    <Panel id="invite" title="Invite a person">
      <form onSubmit={(e) => void form.submit(e)} className="grid gap-3 sm:grid-cols-2">
        <Field label="Email">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} required />
        </Field>
        <Field label="Full name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} required maxLength={120} />
        </Field>
        <Field label="Role">
          <select
            value={role}
            onChange={(e) => {
              setRole(e.target.value as Role);
              setScope([]);
            }}
            className={field}
          >
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        {options.length > 0 && (
          <fieldset className="sm:col-span-2">
            <legend className="text-[13px] text-ink-3">
              {role === "SHELTER_MANAGER" ? "Shelters they manage" : "Centres they manage"}
            </legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {options.map((o) => (
                <label key={o.id} className="tap inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={scope.includes(o.id)}
                    onChange={() => setScope((s) => (s.includes(o.id) ? s.filter((x) => x !== o.id) : [...s, o.id]))}
                  />
                  {o.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" variant="primary" disabled={form.busy}>
            {form.busy ? "Inviting…" : "Send invitation"}
          </Button>
          <Feedback result={form.result} />
        </div>
      </form>
    </Panel>
  );
}

/** The places a manager can have: shelters for shelter managers, centres for centre managers. */
function usePlaceOptions(role: Role) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  if (role === "SHELTER_MANAGER") return { kind: "shelter" as const, noun: "shelters", options: shelters };
  if (role === "COLLECTION_CENTRE_MANAGER") return { kind: "centre" as const, noun: "centres", options: centres };
  return null;
}

/**
 * Changes which shelters or centres a manager runs. The admin reviews the
 * change (added and removed) before confirming; the API checks the places
 * exist, keeps at least one, and refuses an edit from a stale screen.
 */
function PlacesEditor({ user, onDone }: { user: PublicUser; onDone: (r: Result) => void }) {
  const places = usePlaceOptions(user.role);
  const current = places?.kind === "shelter" ? user.shelterIds : user.centreIds;
  const [picked, setPicked] = useState<string[]>(current);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!places) return null;
  const nameOf = (id: string) => places.options.find((o) => o.id === id)?.name ?? id;
  const { added, removed } = placesChange(current, picked);
  const empty = picked.length === 0;
  const unchanged = added.length === 0 && removed.length === 0;
  const save = async () => {
    setBusy(true);
    const key = places.kind === "shelter" ? "shelterIds" : "centreIds";
    const r = await send(
      `/v1/users/${encodeURIComponent(user.sub)}`,
      "PATCH",
      { [key]: picked, expectedVersion: user.version },
      `${user.name} now manages ${picked.map(nameOf).join(", ")}. It applies from their next action.`,
    );
    setBusy(false);
    onDone(r);
  };
  return (
    <div className="mt-2 w-full rounded-md border border-line p-3">
      {!review ? (
        <>
          <fieldset>
            <legend className="text-[13px] text-ink-3">
              {places.noun === "shelters" ? "Shelters" : "Centres"} {user.name} manages
            </legend>
            {places.options.length === 0 ? (
              <p className="mt-1 text-[13px] text-ink-3">No {places.noun} are registered yet.</p>
            ) : (
              <div className="mt-1 flex flex-wrap gap-3">
                {places.options.map((o) => (
                  <label key={o.id} className="tap inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={picked.includes(o.id)}
                      onChange={() => setPicked((s) => (s.includes(o.id) ? s.filter((x) => x !== o.id) : [...s, o.id]))}
                    />
                    {o.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {empty && (
            <p role="alert" className="mt-2 text-[13px] text-short">
              A manager needs at least one {places.kind}. To remove their access, suspend the account instead.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button variant="primary" disabled={empty || unchanged} onClick={() => setReview(true)}>
              Review change
            </Button>
            <Button onClick={() => onDone(null)}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[14px] text-ink">Confirm the change for {user.name}:</p>
          <ul className="mt-1 list-disc pl-5 text-[14px] text-ink-2">
            {added.length > 0 && <li>Adds {added.map(nameOf).join(", ")}</li>}
            {removed.length > 0 && <li>Removes {removed.map(nameOf).join(", ")}</li>}
          </ul>
          <p className="mt-1 text-[13px] text-ink-3">
            It applies from their next action; nothing else about the account changes.
          </p>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Confirm change"}
            </Button>
            <Button disabled={busy} onClick={() => setReview(false)}>
              Back
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function People() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const [editing, setEditing] = useState<string | null>(null);
  const [users, setUsers] = useState<PublicUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState(false);
  const me = useAuthUser();
  const load = useCallback(async () => {
    try {
      setUsers(await allPages<PublicUser>("/v1/users", "users"));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load people.");
    }
  }, []);
  useEffect(() => void load(), [load]);
  const setStatus = async (u: PublicUser, status: "ACTIVE" | "SUSPENDED") => {
    setBusy(true);
    setResult(
      await send(`/v1/users/${encodeURIComponent(u.sub)}`, "PATCH", { status }, (res) =>
        status !== "SUSPENDED"
          ? `${u.name} is active again.`
          : res.sessionsEnded === false
            ? `${u.name} is suspended and blocked from Blanket Run. Signing them out of their other sessions failed, so they may stay signed in to the sign-in service for up to an hour.`
            : `${u.name} is suspended and signed out.`,
      ),
    );
    setBusy(false);
    await load();
  };
  return (
    <Panel id="people" title="People" meta={users ? `${users.length}` : undefined}>
      {error ? (
        <p role="alert" className="text-[14px] text-short">
          {error}
        </p>
      ) : users === null ? (
        <p className="py-3 text-[14px] text-ink-3">Loading…</p>
      ) : (
        <ul className="-my-2 divide-y divide-line">
          {users.map((u) => (
            <li key={u.sub} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-ink">
                  {u.name} <span className="font-normal text-ink-3">· {ROLES.find((r) => r.id === u.role)?.label}</span>
                </p>
                <p className="text-[13px] text-ink-3">{u.email}</p>
                {(u.role === "SHELTER_MANAGER" || u.role === "COLLECTION_CENTRE_MANAGER") && (
                  <p className="text-[13px] text-ink-3">
                    Manages{" "}
                    {(u.role === "SHELTER_MANAGER"
                      ? u.shelterIds.map((id) => shelters.find((x) => x.id === id)?.name ?? id)
                      : u.centreIds.map((id) => centres.find((x) => x.id === id)?.name ?? id)
                    ).join(", ") || "nothing yet"}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusText tone={u.status === "ACTIVE" ? "ok" : u.status === "SUSPENDED" ? "short" : "hold"}>
                  {u.status === "PENDING" ? "Invited" : u.status === "ACTIVE" ? "Active" : "Suspended"}
                </StatusText>
                {(u.role === "SHELTER_MANAGER" || u.role === "COLLECTION_CENTRE_MANAGER") && editing !== u.sub && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setResult(null);
                      setEditing(u.sub);
                    }}
                  >
                    Change places
                  </Button>
                )}
                {u.sub !== me?.sub &&
                  (u.status === "SUSPENDED" ? (
                    <Button disabled={busy} onClick={() => void setStatus(u, "ACTIVE")}>
                      Reactivate
                    </Button>
                  ) : (
                    <Button variant="danger" disabled={busy} onClick={() => void setStatus(u, "SUSPENDED")}>
                      Suspend
                    </Button>
                  ))}
              </div>
              {editing === u.sub && (
                <PlacesEditor
                  user={u}
                  onDone={(r) => {
                    setEditing(null);
                    if (r) {
                      setResult(r);
                      void load();
                    }
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <Feedback result={result} />
    </Panel>
  );
}

function LocationFields({
  lat,
  lng,
  setLat,
  setLng,
  required,
}: {
  lat: string;
  lng: string;
  setLat: (v: string) => void;
  setLng: (v: string) => void;
  required: boolean;
}) {
  return (
    <>
      <Field label={`Latitude${required ? "" : " (optional)"}`}>
        <input
          inputMode="decimal"
          value={lat}
          onChange={(e) => setLat(e.target.value)}
          className={field}
          required={required}
        />
      </Field>
      <Field label={`Longitude${required ? "" : " (optional)"}`}>
        <input
          inputMode="decimal"
          value={lng}
          onChange={(e) => setLng(e.target.value)}
          className={field}
          required={required}
        />
      </Field>
    </>
  );
}

function RegisterCentre() {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const form = useAsyncForm(async () => {
    if (!slug(id)) return { ok: false, text: "Use letters, digits, - or _ for the id (up to 64)." };
    const loc = lat && lng ? { latitude: Number(lat), longitude: Number(lng) } : {};
    return send("/v1/centres", "POST", { centreId: id, name, ...loc }, `${name} is registered.`);
  });
  return (
    <Panel id="add-centre" title="Register a collection centre">
      <form onSubmit={(e) => void form.submit(e)} className="grid gap-3 sm:grid-cols-2">
        <Field label="Id (permanent, e.g. harbor-road)">
          <input value={id} onChange={(e) => setId(e.target.value.trim())} className={cn(field, "mono")} required />
        </Field>
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} required maxLength={120} />
        </Field>
        <LocationFields lat={lat} lng={lng} setLat={setLat} setLng={setLng} required={false} />
        <div className="sm:col-span-2">
          <Button type="submit" variant="primary" disabled={form.busy}>
            Register centre
          </Button>
          <Feedback result={form.result} />
        </div>
      </form>
    </Panel>
  );
}

function RegisterShelter() {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [district, setDistrict] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [occupancy, setOccupancy] = useState("0");
  const [capacity, setCapacity] = useState("");
  const form = useAsyncForm(async () => {
    if (!slug(id)) return { ok: false, text: "Use letters, digits, - or _ for the id (up to 64)." };
    return send(
      "/v1/shelters",
      "POST",
      {
        shelterId: id,
        name,
        district,
        latitude: Number(lat),
        longitude: Number(lng),
        occupancy: Number(occupancy),
        ...(capacity ? { capacity: Number(capacity) } : {}),
      },
      `${name} is registered. Tonight's suggestion appears after the next hourly forecast run.`,
    );
  });
  return (
    <Panel id="add-shelter" title="Register a shelter">
      <form onSubmit={(e) => void form.submit(e)} className="grid gap-3 sm:grid-cols-2">
        <Field label="Id (permanent, e.g. pinecrest)">
          <input value={id} onChange={(e) => setId(e.target.value.trim())} className={cn(field, "mono")} required />
        </Field>
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} required maxLength={120} />
        </Field>
        <Field label="District">
          <input value={district} onChange={(e) => setDistrict(e.target.value)} className={field} maxLength={80} />
        </Field>
        <Field label="Beds (optional)">
          <input inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className={field} />
        </Field>
        <LocationFields lat={lat} lng={lng} setLat={setLat} setLng={setLng} required />
        <Field label="People tonight">
          <input
            inputMode="numeric"
            value={occupancy}
            onChange={(e) => setOccupancy(e.target.value)}
            className={field}
          />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" variant="primary" disabled={form.busy}>
            Register shelter
          </Button>
          <Feedback result={form.result} />
        </div>
      </form>
    </Panel>
  );
}

function RegisterVan() {
  const centres = useVillageStore((s) => s.centres);
  const [id, setId] = useState("");
  const [label, setLabel] = useState("");
  const [slots, setSlots] = useState("40");
  const [home, setHome] = useState("");
  const form = useAsyncForm(async () => {
    if (!slug(id)) return { ok: false, text: "Use letters, digits, - or _ for the id (up to 64)." };
    const r = await send(
      "/v1/vehicles",
      "POST",
      { vehicleId: id, label, capacitySlots: Number(slots), ...(home ? { homeCentreId: home } : {}) },
      `${label} is registered and available for runs.`,
    );
    if (r?.ok) window.dispatchEvent(new Event(VANS_CHANGED));
    return r;
  });
  return (
    <Panel id="add-van" title="Register a van">
      <form onSubmit={(e) => void form.submit(e)} className="grid gap-3 sm:grid-cols-2">
        <Field label="Id (e.g. BR-01)">
          <input value={id} onChange={(e) => setId(e.target.value.trim())} className={cn(field, "mono")} required />
        </Field>
        <Field label="Label">
          <input value={label} onChange={(e) => setLabel(e.target.value)} className={field} required maxLength={80} />
        </Field>
        <Field label="Cargo slots">
          <input inputMode="numeric" value={slots} onChange={(e) => setSlots(e.target.value)} className={field} />
        </Field>
        <Field label="Home centre (optional)">
          <select value={home} onChange={(e) => setHome(e.target.value)} className={field}>
            <option value="">None</option>
            {centres.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" variant="primary" disabled={form.busy}>
            Register van
          </Button>
          <Feedback result={form.result} />
        </div>
      </form>
    </Panel>
  );
}

/**
 * Vans and their status. Out of service stops new runs choosing the van;
 * holds already on it are unaffected (the API keeps them). Every change is a
 * versioned PATCH with an audit entry.
 */
function Vans() {
  const centres = useVillageStore((s) => s.centres);
  const [vans, setVans] = useState<Van[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const load = useCallback(async () => {
    try {
      setVans(await allPages<Van>("/v1/vehicles", "vehicles"));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load vans.");
    }
  }, []);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener(VANS_CHANGED, reload);
    return () => window.removeEventListener(VANS_CHANGED, reload);
  }, [load]);
  const setStatus = async (v: Van, status: Van["status"]) => {
    setBusy(true);
    setResult(
      await send(
        `/v1/vehicles/${encodeURIComponent(v.vehicleId)}`,
        "PATCH",
        { status, expectedVersion: v.version },
        status === "OUT_OF_SERVICE"
          ? `${v.label} is out of service. New runs can't choose it.`
          : `${v.label} is back in service.`,
      ),
    );
    setBusy(false);
    setConfirming(null);
    await load();
  };
  return (
    <Panel id="vans" title="Vans" meta={vans ? `${vans.length}` : undefined}>
      {error ? (
        <p role="alert" className="text-[14px] text-short">
          {error}
        </p>
      ) : vans === null ? (
        <p className="py-3 text-[14px] text-ink-3">Loading…</p>
      ) : vans.length === 0 ? (
        <p className="py-3 text-[14px] text-ink-3">No vans yet. Register one below.</p>
      ) : (
        <ul className="-my-2 divide-y divide-line">
          {vans.map((v) => {
            const home = v.homeCentreId ? (centres.find((c) => c.id === v.homeCentreId)?.name ?? v.homeCentreId) : null;
            const holds = v.assignments.length;
            return (
              <li key={v.vehicleId} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-ink">
                      {v.label} <span className="mono font-normal text-ink-3">{v.vehicleId}</span>
                    </p>
                    <p className="text-[13px] text-ink-3">
                      {home ? `Home ${home} · ` : ""}
                      <span className="num">
                        {v.freeSlots} of {v.capacitySlots}
                      </span>{" "}
                      slots free{holds ? ` · ${holds} ${holds === 1 ? "run" : "runs"} on board` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusText tone={v.status === "AVAILABLE" ? "ok" : "short"}>
                      {v.status === "AVAILABLE" ? "Available" : "Out of service"}
                    </StatusText>
                    {v.status === "AVAILABLE" ? (
                      confirming !== v.vehicleId && (
                        <Button variant="danger" disabled={busy} onClick={() => setConfirming(v.vehicleId)}>
                          Take out of service
                        </Button>
                      )
                    ) : (
                      <Button disabled={busy} onClick={() => void setStatus(v, "AVAILABLE")}>
                        Return to service
                      </Button>
                    )}
                  </div>
                </div>
                {confirming === v.vehicleId && (
                  <div className="mt-2 rounded-md border border-line p-3">
                    <p className="text-[14px] text-ink">Take {v.label} out of service?</p>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Volunteers can't choose it for new runs.
                      {holds ? ` The ${holds} ${holds === 1 ? "run" : "runs"} already on it carry on.` : ""}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button variant="danger" disabled={busy} onClick={() => void setStatus(v, "OUT_OF_SERVICE")}>
                        {busy ? "Saving…" : "Confirm"}
                      </Button>
                      <Button disabled={busy} onClick={() => setConfirming(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Feedback result={result} />
    </Panel>
  );
}

function AdminPage() {
  const live = useVillageStore((s) => s.dataMode === "live");
  const user = useAuthUser();
  const admin = live && user?.role === "PLATFORM_ADMIN";
  return (
    <div data-tour="admin-overview">
      <ViewHeader
        title="Administration"
        purpose="Accounts, access requests, centres, shelters and vans. The full audit log is on the Activity page."
      />
      {!admin ? (
        <SourceNotice>
          {live
            ? "Only platform administrators can manage accounts and register places."
            : "Sign in as a platform administrator to manage accounts and register centres, shelters and vans."}
        </SourceNotice>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="space-y-5">
            <AccessRequests />
            <InviteUser />
            <People />
          </div>
          <div className="space-y-5">
            <RegisterCentre />
            <RegisterShelter />
            <Vans />
            <RegisterVan />
          </div>
        </div>
      )}
    </div>
  );
}
