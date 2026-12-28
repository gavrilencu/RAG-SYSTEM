"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, type GroupRef, type Space } from "@/lib/api";
import { GroupPicker } from "@/components/admin/GroupPicker";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, Field, Hint, Input, Modal, SettingRow, Switch, toast } from "@/components/ui";

const EMPTY: Space = { id: "", name: "", description: "", readers: [], uploaders: [], validators: [], require_approval: true };

export default function SpacesPage() {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [edit, setEdit] = useState<Space | null>(null);
  const load = useCallback(() => api<{ spaces: Space[] }>("/api/admin/spaces").then((r) => setSpaces(r.spaces)).catch((e) => toast(e.message, "err")), []);
  useEffect(() => { load(); }, [load]);

  async function remove(s: Space) {
    if (!confirm(`Ștergi spațiul „${s.name}”?`)) return;
    try { await api(`/api/admin/spaces/${s.id}`, { method: "DELETE" }); toast(`Spațiul „${s.name}” a fost șters`); load(); }
    catch (e) { toast((e as Error).message, "err"); }
  }

  return (
    <>
      <PageTitle title="Spații și roluri"
        action={<Button variant="primary" onClick={() => setEdit(EMPTY)}><Plus className="size-4" /> Spațiu nou</Button>} />

      <Card>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Spațiu</th>
                <th><span className="inline-flex items-center gap-1.5">Cititori <Hint text="Primesc răspunsuri din documentele spațiului. Fără grupe = toți utilizatorii." /></span></th>
                <th><span className="inline-flex items-center gap-1.5">Contributori <Hint text="Încarcă documente și versiuni noi. Văd doar Biblioteca." /></span></th>
                <th><span className="inline-flex items-center gap-1.5">Validatori <Hint text="Aprobă sau resping, setează valabilitatea, retrag. Nu își pot aproba propriile încărcări." /></span></th>
                <th>Validare</th>
                <th className="num">Documente</th>
                <th className="num">Acțiuni</th>
              </tr>
            </thead>
            <tbody>
              {spaces?.map((s) => (
                <tr key={s.id}>
                  <td><div className="font-medium">{s.name}</div>{s.description && <div className="max-w-[240px] truncate text-[12px] text-fg-3">{s.description}</div>}</td>
                  <td><Groups groups={s.readers} empty="Toți" /></td>
                  <td><Groups groups={s.uploaders} empty="Administratori" /></td>
                  <td><Groups groups={s.validators} empty="Administratori" /></td>
                  <td>{s.require_approval ? <Badge tone="ok">Obligatorie</Badge> : <Badge tone="warn">Dezactivată</Badge>}</td>
                  <td className="num text-fg-2">{s.documents ?? 0}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEdit(s)} title="Editează"><Pencil className="size-3.5" /></Button>
                      <Button size="sm" variant="ghost" className="hover:text-err" disabled={s.id === "general"} onClick={() => remove(s)} title="Șterge"><Trash2 className="size-3.5" /></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {edit && <SpaceDialog initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function Groups({ groups, empty }: { groups: GroupRef[]; empty: string }) {
  if (!groups.length) return <span className="text-fg-3">{empty}</span>;
  return (
    <div className="flex max-w-[220px] flex-wrap gap-1">
      {groups.map((g) => <span key={g.dn} title={g.dn} className="rounded-sm border border-line bg-surface-2 px-1.5 py-px text-[12px] text-fg-2">{g.name || g.dn}</span>)}
    </div>
  );
}

function SpaceDialog({ initial, onClose, onSaved }: { initial: Space; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<Space>(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Space>(k: K, v: Space[K]) => setS({ ...s, [k]: v });
  const save = async () => {
    setBusy(true);
    try {
      await api("/api/admin/spaces", { method: "POST", json: { ...s, id: s.id || null } });
      toast(`Spațiul „${s.name}” a fost salvat`);
      onSaved();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy(false);
  };
  return (
    <Modal title={initial.id ? "Editare spațiu" : "Spațiu nou"} onClose={onClose} size="lg"
      footer={<><Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button><Button size="sm" variant="primary" loading={busy} disabled={!s.name.trim()} onClick={save}>Salvează</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Nume"><Input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="ex. Retail, Juridic, HR" /></Field>
        <Field label="Descriere"><Input value={s.description} onChange={(e) => set("description", e.target.value)} placeholder="Opțional" /></Field>
      </div>
      <Field label="Cititori" hint="Contributorii și validatorii sunt automat și cititori.">
        <GroupPicker value={s.readers} onChange={(v) => set("readers", v)} empty="Toți utilizatorii" />
      </Field>
      <Field label="Contributori">
        <GroupPicker value={s.uploaders} onChange={(v) => set("uploaders", v)} empty="Doar administratorii" />
      </Field>
      <Field label="Validatori">
        <GroupPicker value={s.validators} onChange={(v) => set("validators", v)} empty="Doar administratorii" />
      </Field>
      <SettingRow title="Validare obligatorie la încărcare" hint="Dacă e oprită, documentele contributorilor se publică imediat (rămân în jurnalul de audit).">
        <Switch checked={s.require_approval} onChange={(v) => set("require_approval", v)} />
      </SettingRow>
    </Modal>
  );
}
