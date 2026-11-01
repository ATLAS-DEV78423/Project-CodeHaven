import { useId } from "react";
import { Copy, RotateCw, X } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { AnimatedList } from "../../components/magicui/animated-list.tsx";
import { CopyToast, announceCopy } from "../../components/kokonut/copy-toast.tsx";

/** A sample token, because a server render cannot press Create. */
const NEWEST_LINK = "https://app.codehaven.dev/invite/4f1a9c2e7b6d48f0a3c5e9b2d7f10468";

const HASHED =
  "the API keeps only a sha256 hash of the token, so this link cannot be shown again";

const INVITES: ReadonlyArray<{ id: string; role: string; made: string; expires: string; uses: string }> = [
  { id: "i-1", role: "editor", made: "created 2 minutes ago", expires: "expires in 7 days", uses: "0 of 1 used" },
  { id: "i-2", role: "commenter", made: "created 2 days ago", expires: "expires in 5 days", uses: "1 of 3 used" },
  { id: "i-3", role: "viewer", made: "created 3 weeks ago", expires: "expired 2 days ago", uses: "0 of 1 used" },
];

const Select = ({
  label,
  hint,
  value,
  options,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly options: readonly string[];
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[12px] font-medium leading-none text-fg-2">
        {label}
      </label>
      <select
        id={id}
        defaultValue={value}
        className="ring-focus h-[46px] w-full rounded-[8px] border border-line bg-ink-780 px-3 text-sm text-fg transition-colors hover:bg-ink-770"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <p className="text-[12px] leading-snug text-fg-4">{hint}</p>
    </div>
  );
};

export const Invitations = () => {
  const link = NEWEST_LINK;

  const copy = (value: string): void => {
    announceCopy(value, navigator.clipboard?.writeText(value));
  };

  return (
    <SettingsShell section="invitations">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Invitations</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            An invitation is a link, not an email: the API mints a token, returns it once, and stores only
            its hash.
          </p>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_360px]">
          <section className="rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 className="text-[13px] font-semibold text-fg">New invitation</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Select
                label="Role"
                value="editor"
                options={["editor", "commenter", "viewer"]}
                hint="Owner is not offerable: a workspace has one owner."
              />
              <Select
                label="Expires in"
                value="7 days"
                options={["1 day", "7 days", "30 days"]}
                hint="The mint refuses a past expiry."
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-[11.5px] leading-relaxed text-fg-4">
                Single use by default. The token travels once, in the response to this request.
              </p>
              <Button size="md" className="shrink-0">
                Create invitation
              </Button>
            </div>
          </section>

          <section className="rounded-[16px] border border-violet-500/25 bg-violet-500/[0.06] p-4">
            <h2 className="text-[13px] font-semibold text-fg">The newest link</h2>
            <code className="mt-2.5 block break-all rounded-[8px] border border-line bg-ink-900 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-2">
              {link}
            </code>
            <div className="mt-2.5">
              <Button size="md" icon={<Copy size={13} />} onClick={() => copy(link)}>
                Copy link
              </Button>
              {/*
                The sentence sits under the button, not beside it. Beside it, the
                row was wider than this card (a two-column grid, ~330px of text
                width) and the sentence's first character was clipped by the
                card's edge — the button and the text together do not fit, and
                neither shrinks.
              */}
              <p className="mt-2 text-[11px] leading-relaxed text-fg-4">
                Paste it into the channel you already share.
              </p>
            </div>
            <p className="mt-2.5 text-[11.5px] leading-relaxed text-fg-3">
              <strong className="font-medium text-fg">This link is shown once.</strong> It is not stored —
              {" "}
              {HASHED}.
            </p>
          </section>
        </div>

        <section className="mt-5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[13px] font-semibold text-fg">Open invitations</h2>
            <span className="text-[11px] text-fg-4">3 links, 2 still usable</span>
          </div>
          <AnimatedList className="mt-2" delay={4000}>
            {INVITES.map((invite) => (
              <div
                key={invite.id}
                className="flex w-full flex-wrap items-center gap-2.5 rounded-[12px] border border-line bg-ink-850 px-3.5 py-3"
              >
                <Badge>{invite.role}</Badge>
                <span className="text-[11.5px] text-fg-4">
                  {invite.made} · {invite.expires} · {invite.uses}
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled
                    title={HASHED}
                    className="ring-focus inline-flex h-7 cursor-not-allowed items-center gap-1 rounded-[6px] border border-line px-2 text-[11.5px] text-fg-4 opacity-45"
                  >
                    <Copy aria-hidden size={11} />
                    Copy link
                  </button>
                  <button
                    type="button"
                    className="ring-focus inline-flex h-7 items-center gap-1 rounded-[6px] border border-line px-2 text-[11.5px] text-fg-2 transition-colors hover:bg-ink-800 hover:text-fg"
                  >
                    <RotateCw aria-hidden size={11} />
                    Regenerate
                  </button>
                  <button
                    type="button"
                    className="ring-focus inline-flex h-7 items-center gap-1 rounded-[6px] border border-danger/30 px-2 text-[11.5px] text-danger transition-colors hover:bg-danger/10"
                  >
                    <X aria-hidden size={11} />
                    Revoke
                  </button>
                </span>
              </div>
            ))}
          </AnimatedList>
          <p className="mt-2 px-1 text-[11px] leading-relaxed text-fg-4">
            Regenerate revokes the old token first, so the link already sent stops working. A row cannot
            copy its link back: {HASHED}.
          </p>
        </section>
      </div>
      <CopyToast />
    </SettingsShell>
  );
};
