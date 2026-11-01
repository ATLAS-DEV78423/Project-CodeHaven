/* Vendored from magicui apps/www/registry/magicui/file-tree.tsx. MIT.
 * source: magicuidesign/magicui/apps/www/registry/magicui/file-tree.tsx
 * Trimmed: sort modes, the auto-expand walk and collapse-all are dropped. */

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useState,
  type ButtonHTMLAttributes,
  type ComponentPropsWithoutRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { FileIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { ScrollArea } from "./ui/scroll-area.tsx";

export interface TreeViewElement {
  readonly id: string;
  readonly name: string;
  readonly type?: "file" | "folder";
  readonly isSelectable?: boolean;
  readonly children?: TreeViewElement[];
}

interface TreeContextProps {
  readonly selectedId: string | undefined;
  readonly expandedItems: string[] | undefined;
  readonly indicator: boolean;
  readonly handleExpand: (id: string) => void;
  readonly selectItem: (id: string) => void;
  readonly setExpandedItems?: Dispatch<SetStateAction<string[] | undefined>>;
  readonly openIcon?: ReactNode;
  readonly closeIcon?: ReactNode;
  readonly direction: "rtl" | "ltr";
}

const TreeContext = createContext<TreeContextProps | null>(null);
const useTree = (): TreeContextProps => {
  const context = useContext(TreeContext);
  if (context === null) throw new Error("useTree must be used within a TreeProvider");
  return context;
};
const isFolderElement = (element: TreeViewElement): boolean =>
  element.type !== undefined ? element.type === "folder" : Array.isArray(element.children);

const renderTreeElements = (elements: TreeViewElement[]): ReactNode =>
  elements.map((element) =>
    isFolderElement(element) ? (
      <Folder key={element.id} value={element.id} element={element.name} isSelectable={element.isSelectable}>
        {Array.isArray(element.children) ? renderTreeElements(element.children) : null}
      </Folder>
    ) : (
      <File key={element.id} value={element.id} isSelectable={element.isSelectable}>
        <span>{element.name}</span>
      </File>
    ),
  );

type RootProps = Omit<ComponentPropsWithoutRef<typeof AccordionPrimitive.Root>, "defaultValue" | "onValueChange" | "type" | "value">;
export interface TreeViewProps extends RootProps {
  readonly initialSelectedId?: string;
  readonly indicator?: boolean;
  readonly elements?: TreeViewElement[];
  readonly initialExpandedItems?: string[];
  readonly openIcon?: ReactNode;
  readonly closeIcon?: ReactNode;
}

export const Tree = forwardRef<HTMLDivElement, TreeViewProps>(
  ({ className, elements, initialSelectedId, initialExpandedItems, children, indicator = true, openIcon, closeIcon, dir, ...props }, ref) => {
    const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);
    const [expandedItems, setExpandedItems] = useState<string[] | undefined>(initialExpandedItems);
    const selectItem = useCallback((id: string) => setSelectedId(id), []);
    const handleExpand = useCallback((id: string) => {
      setExpandedItems((prev) =>
        prev?.includes(id) ? prev.filter((item) => item !== id) : [...(prev ?? []), id],
      );
    }, []);
    const direction = dir === "rtl" ? "rtl" : "ltr";

    return (
      <TreeContext.Provider
        value={{
          selectedId, expandedItems, handleExpand, selectItem, setExpandedItems,
          indicator, openIcon, closeIcon, direction,
        }}
      >
        <div data-vendored className={cn("size-full text-fg-2", className)}>
          <ScrollArea ref={ref} className="relative h-full px-2" dir={dir}>
            <AccordionPrimitive.Root
              {...props}
              type="multiple"
              value={expandedItems}
              className="flex flex-col gap-1"
              dir={dir}
            >
              {children ?? (elements !== undefined ? renderTreeElements(elements) : null)}
            </AccordionPrimitive.Root>
          </ScrollArea>
        </div>
      </TreeContext.Provider>
    );
  },
);
Tree.displayName = "Tree";

export interface FolderProps extends ComponentPropsWithoutRef<typeof AccordionPrimitive.Item> {
  readonly element: string;
  readonly isSelectable?: boolean;
  readonly isSelect?: boolean;
}

export const Folder = forwardRef<HTMLDivElement, FolderProps>(
  ({ className, element, value, isSelectable = true, isSelect, children, ...props }, ref) => {
    const { direction, handleExpand, expandedItems, indicator, selectedId, selectItem, openIcon, closeIcon } =
      useTree();
    const isSelected = isSelect ?? selectedId === value;

    return (
      <AccordionPrimitive.Item ref={ref} {...props} value={value} className="relative h-full overflow-hidden">
        <AccordionPrimitive.Trigger
          className={cn(
            "flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-fg-3 transition-colors hover:text-fg",
            isSelected && isSelectable && "bg-ink-800 text-fg",
            isSelectable ? "cursor-pointer" : "cursor-not-allowed opacity-50",
            className,
          )}
          disabled={!isSelectable}
          onClick={() => {
            selectItem(value);
            handleExpand(value);
          }}
        >
          {expandedItems?.includes(value)
            ? (openIcon ?? <FolderOpenIcon className="size-4" />)
            : (closeIcon ?? <FolderIcon className="size-4" />)}
          <span>{element}</span>
        </AccordionPrimitive.Trigger>
        <AccordionPrimitive.Content className="relative h-full overflow-hidden text-[13px]">
          {indicator && (
            <div aria-hidden dir={direction} className="absolute left-1.5 h-full w-px rounded-md bg-line py-3" />
          )}
          <AccordionPrimitive.Root
            dir={direction}
            type="multiple"
            className="ml-5 flex flex-col gap-1 py-1"
            value={expandedItems}
          >
            {children}
          </AccordionPrimitive.Root>
        </AccordionPrimitive.Content>
      </AccordionPrimitive.Item>
    );
  },
);
Folder.displayName = "Folder";

export interface FileProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly value: string;
  readonly handleSelect?: (id: string) => void;
  readonly isSelectable?: boolean;
  readonly isSelect?: boolean;
  readonly fileIcon?: ReactNode;
}

export const File = forwardRef<HTMLButtonElement, FileProps>(
  ({ value, className, handleSelect, onClick, isSelectable = true, isSelect, fileIcon, children, ...props }, ref) => {
    const { selectedId, selectItem } = useTree();
    const isSelected = isSelect ?? selectedId === value;

    return (
      <button
        ref={ref}
        type="button"
        disabled={!isSelectable}
        className={cn(
          "ring-focus flex w-fit items-center gap-1 rounded-md px-1.5 py-1 pr-1 text-[13px] text-fg-3 transition-colors hover:text-fg",
          isSelected && isSelectable && "bg-ink-800 text-fg",
          isSelectable ? "cursor-pointer" : "cursor-not-allowed opacity-50",
          className,
        )}
        onClick={(event) => {
          selectItem(value);
          handleSelect?.(value);
          onClick?.(event);
        }}
        {...props}
      >
        {fileIcon ?? <FileIcon className="size-4" />}
        {children}
      </button>
    );
  },
);
File.displayName = "File";
