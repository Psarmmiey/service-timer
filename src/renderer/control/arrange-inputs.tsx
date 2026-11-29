import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { AppState } from "../../shared/ipc";
import { GROUP_LABELS, type InputGroup, type InputSetup } from "../../shared/vmix";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../shared/ui";
import { send } from "./common";

const GROUP_OPTIONS: { value: InputGroup; label: string }[] = [
  { value: "camera", label: GROUP_LABELS.camera },
  { value: "word", label: GROUP_LABELS.word },
  { value: "slides", label: GROUP_LABELS.slides },
  { value: "videos", label: GROUP_LABELS.videos },
  { value: "ontop", label: "On top of the picture" },
  { value: "hidden", label: "Hidden" },
];

/** Name, group and hide each vMix input once; the Stream console uses this every Sunday. */
export function ArrangeInputsDialog({ state, open, onOpenChange }: { state: AppState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [draft, setDraft] = useState<Record<string, InputSetup>>({});
  const [url, setUrl] = useState(state.vmix.url);

  useEffect(() => {
    if (!open) return;
    setUrl(state.vmix.url);
    // Start from what's shown now (saved choices, or the guesses), so saving keeps the guesses.
    setDraft(Object.fromEntries(state.vmix.inputs.map((input) => [input.key, {
      name: input.name,
      group: input.group,
      ...(input.channel ? { channel: input.channel } : {}),
      ...(input.ndiSource ? { ndiSource: input.ndiSource } : {}),
    }])));
  }, [open]);

  const change = (key: string, patch: Partial<InputSetup>) => setDraft((current) => ({ ...current, [key]: { ...current[key], ...patch } }));

  const save = () => {
    const inputs = { ...(state.settings.vmix?.inputs ?? {}), ...draft };
    send({ type: "saveSettings", settings: { ...state.settings, vmix: { ...state.settings.vmix, enabled: true, url: url.trim() || state.vmix.url, inputs } } });
    toast.success("Inputs arranged");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(680px,calc(100vh-48px))] w-[min(980px,calc(100vw-32px))] max-w-none flex-col gap-0 p-0">
        <div className="border-b border-zinc-200 px-5 py-3 pr-12">
          <DialogTitle>Arrange inputs</DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Give each vMix input a plain name and a group. Only "On top" inputs can go over the picture; cameras and slides never can. Hidden inputs don't appear in the console.
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          <table className="w-full text-sm" aria-label="vMix inputs">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <th className="py-1.5 pr-2">#</th>
                <th className="py-1.5 pr-2">In vMix</th>
                <th className="py-1.5 pr-2">Name in the console</th>
                <th className="py-1.5 pr-2">Group</th>
                <th className="py-1.5">Channel or NDI source</th>
              </tr>
            </thead>
            <tbody>
              {state.vmix.inputs.map((input) => {
                const row = draft[input.key] ?? {};
                return (
                  <tr key={input.key} className={`border-t border-zinc-100 ${row.group === "hidden" ? "text-zinc-400" : ""}`}>
                    <td className="py-1.5 pr-2 tabular-nums text-zinc-500">{input.number}</td>
                    <td className="max-w-[220px] py-1.5 pr-2"><div className="truncate" title={input.title}>{input.title}</div><div className="text-[11px] text-zinc-500">{input.type}</div></td>
                    <td className="py-1.5 pr-2"><Input className="h-8" aria-label={`Name for ${input.title}`} maxLength={60} value={row.name ?? ""} onChange={(event) => change(input.key, { name: event.target.value })} /></td>
                    <td className="py-1.5 pr-2">
                      <Select value={row.group ?? "slides"} onValueChange={(group) => change(input.key, { group: group as InputGroup, ...(group === "ontop" && !row.channel ? { channel: 1 } : {}) })}>
                        <SelectTrigger className="h-8 w-[190px]" aria-label={`Group for ${input.title}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{GROUP_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </td>
                    <td className="py-1.5">
                      {row.group === "ontop" ? (
                        <Select value={String(row.channel ?? 1)} onValueChange={(channel) => change(input.key, { channel: Number(channel) })}>
                          <SelectTrigger className="h-8 w-[130px]" aria-label={`Overlay channel for ${input.title}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{[1, 2, 3, 4].map((channel) => <SelectItem key={channel} value={String(channel)}>Channel {channel}</SelectItem>)}</SelectContent>
                        </Select>
                      ) : input.type.toLowerCase() === "ndi" ? (
                        <Input className="h-8" aria-label={`NDI source for ${input.title}`} placeholder="e.g. MSI (EasyWorship - Live)" value={row.ndiSource ?? ""} onChange={(event) => change(input.key, { ndiSource: event.target.value })} />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-zinc-500">
            Items on the same channel replace each other (for example two lower thirds). Put the corner logo on its own channel so it stays up. The NDI source name is shown in vMix when you open the input's settings; Reconnect selects it again.
          </p>
        </div>
        <footer className="flex flex-wrap items-end gap-3 border-t border-zinc-200 px-5 py-3">
          <label className="grid gap-1 text-xs font-medium">vMix address
            <Input className="h-8 w-[240px]" value={url} onChange={(event) => setUrl(event.target.value)} aria-label="vMix address" />
          </label>
          <div className="flex-1" />
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="default" onClick={save}>Save</Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
