/* Vendored from kokonutui components/kokonutui/ai-prompt.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-prompt.tsx
 * Trimmed: shadcn Textarea/DropdownMenu and useAutoResizeTextarea replaced by a plain textarea
 * and an inline panel; the promo header, the effort control, the picked-command chip and the
 * Claude mark (an inline hex fill) are dropped. Slash commands, attachments, model switching,
 * drag-drop, ↑ recall and Stop are kept. */

import { ArrowUp, Bot, Check, ChevronDown, FileText, Square, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface PromptCommand { readonly id: string; readonly label: string; readonly description?: string }
export interface PromptAttachment { readonly id: string; readonly file: File }
export interface PromptModel { readonly name: string; readonly description?: string }
interface AIPromptProps {
  readonly models?: readonly PromptModel[];
  readonly defaultModel?: string;
  readonly placeholder?: string;
  readonly onSubmit?: (value: string, model: string, options: { files: File[]; signal: AbortSignal; command: PromptCommand | null }) => unknown;
  readonly onStop?: () => void;
  readonly onAttach?: (files: FileList | File[]) => void;
  readonly commands?: readonly PromptCommand[];
  readonly className?: string;
}

const DEFAULT_COMMANDS: readonly PromptCommand[] = [
  { id: "summarize", label: "Summarize", description: "Shorten text or files" },
  { id: "translate", label: "Translate", description: "Into another language" },
  { id: "explain", label: "Explain", description: "Step by step, in plain words" },
  { id: "code", label: "Write code", description: "Functions, tests and fixes" },
];
const DEFAULT_MODELS: readonly PromptModel[] = [
  { name: "Opus 5.5", description: "Most capable, for complex work" },
  { name: "Sonnet 5.5", description: "Fast and smart for everyday tasks" },
  { name: "Haiku 5.5", description: "Fastest, no thinking step" },
];

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const WHITESPACE = /\s/;
const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
const ghost = "flex h-7 items-center gap-1.5 rounded-full px-2 text-[12px] text-fg-3 transition-colors duration-150 hover:bg-white/5 hover:text-fg";
const panel = "absolute bottom-full left-0 z-10 mb-2 w-64 rounded-xl border border-line bg-ink-870 p-1 shadow-lg";

export default function AIPrompt({
  models = DEFAULT_MODELS, defaultModel, placeholder = "Ask anything. Type / for commands",
  onSubmit, onStop, onAttach, commands = DEFAULT_COMMANDS, className,
}: AIPromptProps) {
  const [value, setValue] = useState("");
  const [command, setCommand] = useState<PromptCommand | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const [responding, setResponding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [selectedModel, setSelectedModel] = useState(() => models.some((m) => m.name === defaultModel) ? (defaultModel as string) : (models[0]?.name ?? ""));
  const abortRef = useRef<AbortController | null>(null); const nextIdRef = useRef(0); const lastSentRef = useRef("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuId = useId(); const textareaId = useId();

  // Grow with the text, between one line and about ten.
  useEffect(() => {
    const node = textareaRef.current; if (!node) return;
    node.style.height = "auto"; node.style.height = `${Math.min(node.scrollHeight, 200)}px`;
  }, [value]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const slashQuery = !command && value.startsWith("/") && !WHITESPACE.test(value) ? value.slice(1).toLowerCase() : null;
  const matches = slashQuery === null ? [] : commands.filter((item) => item.label.toLowerCase().includes(slashQuery));
  const menuOpen = matches.length > 0 && !menuDismissed;
  const activeIndex = Math.min(menuIndex, matches.length - 1);
  const canSend = (value.trim() !== "" || attachments.length > 0) && !responding;

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    onAttach?.(files);
    setAttachments((current) => [...current, ...list.map((file) => {
      nextIdRef.current += 1; return { id: `a-${nextIdRef.current}`, file };
    })]);
  };
  const pickCommand = (picked: PromptCommand) => {
    setCommand(picked); setValue(""); setMenuIndex(0); textareaRef.current?.focus();
  };

  const submit = async () => {
    if (!canSend) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const files = attachments.map((item) => item.file);
    const sent = command;
    lastSentRef.current = value;
    setValue(""); setAttachments([]); setCommand(null); setResponding(true);
    try {
      await (onSubmit ? onSubmit(value, selectedModel, { files, signal: controller.signal, command: sent })
        : new Promise<void>((resolve) => setTimeout(resolve, 900)));
    } finally {
      if (abortRef.current === controller) { abortRef.current = null; setResponding(false); }
    }
  };
  const stop = () => {
    abortRef.current?.abort(); abortRef.current = null; setResponding(false); onStop?.(); textareaRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (menuOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setMenuIndex((activeIndex + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length); return;
      }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); pickCommand(matches[activeIndex]); return; }
      if (event.key === "Escape") { event.preventDefault(); setMenuDismissed(true); return; }
    }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); return; }
    if (event.key === "ArrowUp" && value === "" && lastSentRef.current !== "") { setValue(lastSentRef.current); return; }
    if (event.key === "Backspace" && value === "" && command) setCommand(null);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("relative flex w-full max-w-md flex-col gap-2 rounded-2xl border border-line bg-ink-870 p-2", className)}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
        {dragging && <p className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-2xl border border-dashed border-violet-300 bg-ink-900/90 text-[12px] text-fg-2">Drop files to attach</p>}

        {attachments.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 px-1">
            {attachments.map((attachment) => (
              <li key={attachment.id} className="flex h-9 max-w-48 items-center gap-2 rounded-lg bg-ink-900 py-1 pl-1 pr-1.5 ring-1 ring-line">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/5 text-fg-4"><FileText className="size-3.5" /></span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[11.5px] text-fg">{attachment.file.name}</span>
                  <span className="block text-[10px] tabular-nums text-fg-4">{formatSize(attachment.file.size)}</span>
                </span>
                <button type="button" aria-label={`Remove ${attachment.file.name}`} className="ring-focus grid size-5 shrink-0 place-items-center rounded text-fg-4 hover:text-fg" onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}><X className="size-3" /></button>
              </li>
            ))}
          </ul>
        )}

        <AnimatePresence>
          {menuOpen && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12, ease: EASE_OUT }}
              className={cn(panel, "bottom-full mb-10")} role="listbox" aria-label="Commands" id={menuId}>
              {matches.map((item, index) => (
                <div key={item.id} role="option" aria-selected={index === activeIndex} tabIndex={-1} onClick={() => pickCommand(item)}
                  onMouseDown={(event) => event.preventDefault()} onPointerMove={() => setMenuIndex(index)}
                  className={cn("flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[12px]", index === activeIndex && "bg-white/8")}>
                  <span className="text-fg-2">/{item.label.toLowerCase()}</span><span className="truncate text-[11px] text-fg-4">{item.description}</span>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <label className="sr-only" htmlFor={textareaId}>Prompt</label>
        <textarea id={textareaId} ref={textareaRef} rows={1} value={value} aria-controls={menuOpen ? menuId : undefined}
          placeholder={command ? `/${command.label} — add your message` : placeholder} onKeyDown={handleKeyDown}
          onChange={(event) => { setValue(event.target.value); setMenuDismissed(false); setMenuIndex(0); }}
          onPaste={(event) => { if (event.clipboardData.files.length > 0) addFiles(event.clipboardData.files); }}
          className="max-h-[200px] min-h-14 w-full resize-none bg-transparent px-2 py-1.5 text-[13px] leading-relaxed text-fg outline-none placeholder:text-fg-4" />

        <div className="flex items-center gap-1 px-1">
          <label className="ring-focus grid size-7 cursor-pointer place-items-center rounded-full text-[15px] leading-none text-fg-4 hover:bg-white/5 hover:text-fg">
            <input type="file" multiple className="sr-only" onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ""; }} />
            <span aria-hidden>+</span><span className="sr-only">Attach files</span>
          </label>

          <div className="relative">
            <button type="button" className={ghost} aria-expanded={modelOpen} onClick={() => setModelOpen((open) => !open)}>
              <Bot aria-hidden className="size-3.5" /><span className="font-medium text-fg-2">{selectedModel}</span>
              <ChevronDown aria-hidden className={cn("size-3 opacity-50 transition-transform", modelOpen && "rotate-180")} /></button>
            {modelOpen && (
              <div className={panel} role="menu">
                {models.map((model) => (
                  <button key={model.name} type="button" role="menuitem" onClick={() => { setSelectedModel(model.name); setModelOpen(false); }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/5">
                    <Bot aria-hidden className="size-3.5 shrink-0 text-fg-4" />
                    <span className="min-w-0 flex-1 text-[12px] text-fg">{model.name}
                      {model.description && <span className="block truncate text-[11px] text-fg-4">{model.description}</span>}
                    </span>
                    <Check aria-hidden className={cn("size-3.5 shrink-0 text-fg", model.name !== selectedModel && "invisible")} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <button type="button" onClick={() => (responding ? stop() : void submit())} disabled={!responding && !canSend}
            aria-label={responding ? "Stop" : "Send"} className={cn("ring-focus ml-auto grid size-8 place-items-center rounded-full transition-opacity disabled:opacity-30",
              responding ? "bg-ink-800 text-fg ring-1 ring-line hover:bg-ink-780" : "bg-fg text-ink-950")}>
            {responding ? <Square aria-hidden className="size-3" /> : <ArrowUp className="size-4" />}
          </button>
        </div>
      </div>
    </MotionConfig>
  );
}
