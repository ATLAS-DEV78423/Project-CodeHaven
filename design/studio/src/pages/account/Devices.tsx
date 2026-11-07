import { useState } from "react";
import { Laptop, Server, Smartphone } from "lucide-react";
import SlideToConfirm from "../../components/kokonut/slide-to-confirm.tsx";
import { cn } from "../../lib/cn.ts";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";

interface Device {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  readonly place: string;
  readonly seen: string;
  readonly current: boolean;
  readonly icon: typeof Laptop;
}

const DEVICES: readonly Device[] = [
  { id: "d-1", name: "MacBook Pro 16″", detail: "Chrome 141 · macOS 15.4", place: "Lisbon, PT", seen: "now", current: true, icon: Laptop },
  { id: "d-2", name: "ThinkPad X1 Carbon", detail: "Firefox 142 · Ubuntu 24.04", place: "Lisbon, PT", seen: "2 hours ago", current: false, icon: Laptop },
  { id: "d-3", name: "iPhone 15", detail: "Safari · iOS 19", place: "Porto, PT", seen: "yesterday at 18:04", current: false, icon: Smartphone },
  { id: "d-4", name: "codehaven-cli 2.4", detail: "CI runner · Linux 6.8", place: "Frankfurt, DE", seen: "6 days ago", current: false, icon: Server },
];

export const Devices = () => {
  const [revoked, setRevoked] = useState<readonly string[]>([]);
  const others = DEVICES.filter((device) => !device.current).map((device) => device.id);
  const allOthersRevoked = others.every((id) => revoked.includes(id));

  return (
    <SettingsShell section="devices">
    <div className="mx-auto w-full max-w-[860px] px-6 py-10">
      <header>
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Account</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.01em] text-fg">Devices</h1>
        <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-fg-3">
          Every session holding a refresh token for your account. Revoke anything you do not recognise.
        </p>
      </header>

      <Alert className="mt-5">
        <span className="font-medium text-fg-2">This list is a shape:</span> no route reports the devices
        attached to your account, so the rows below are the shape that list will take — not sessions the
        server has confirmed. The revoke controls are not wired to anything yet.
      </Alert>

      <ul className="mt-6 overflow-hidden rounded-[16px] border border-line bg-ink-850">
        {DEVICES.map((device) => {
          const isRevoked = revoked.includes(device.id);
          const Icon = device.icon;
          return (
            <li
              key={device.id}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-line px-4 py-3.5 last:border-b-0",
                isRevoked && "opacity-50",
              )}
            >
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-white/[0.06] text-fg-3">
                <Icon size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[13px] font-medium text-fg">{device.name}</p>
                  {device.current && <Badge tone="success">This device</Badge>}
                  {isRevoked && <Badge tone="danger">Revoked</Badge>}
                </div>
                <p className="mt-0.5 text-[11.5px] text-fg-4">
                  {device.detail} · {device.place} · last seen {device.seen}
                </p>
              </div>
              <Button
                variant="secondary"
                size="md"
                disabled={device.current || isRevoked}
                title={device.current ? "This is the device you are using" : undefined}
                onClick={() => setRevoked((list) => [...list, device.id])}
              >
                {isRevoked ? "Revoked" : "Revoke"}
              </Button>
            </li>
          );
        })}
      </ul>

      <section className="mt-6 rounded-[16px] border border-line bg-ink-850 p-5">
        <h2 className="text-[13px] font-semibold text-fg">Sign out everywhere</h2>
        <p className="mt-1.5 max-w-[56ch] text-[12.5px] leading-relaxed text-fg-3">
          Revokes every other session at once. This device stays signed in, so you are not locked out.
        </p>
        <div className="mt-4">
          <SlideToConfirm
            label="Sign out everywhere"
            confirmingLabel="Signing out"
            doneLabel="Signed out"
            onConfirm={() => setRevoked(others)}
          />
        </div>
        {allOthersRevoked && (
          <p className="mt-3 text-[11.5px] text-fg-4">
            Every other device was revoked. Only this session is left.
          </p>
        )}
      </section>
    </div>
    </SettingsShell>
  );
};
