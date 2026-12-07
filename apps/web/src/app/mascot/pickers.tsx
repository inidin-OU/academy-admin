"use client";

/** The folder picker and the list of failed files that the whole-set upload and the folder upload share. */
import { quiet } from "@/components/shell";
import { type Outcome } from "./model";

/** A button that opens the browser's folder chooser and hands over the files of the folder picked. */
export function FolderPicker({
  label,
  disabled,
  onPick,
}: {
  label: string;
  disabled: boolean;
  onPick: (files: FileList) => void;
}) {
  return (
    <label className={`${quiet} inline-block cursor-pointer`}>
      {label}
      <input
        type="file"
        className="hidden"
        multiple
        disabled={disabled}
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          const l = e.target.files;
          if (l?.length) onPick(l);
          e.target.value = "";
        }}
      />
    </label>
  );
}

/** The files an upload could not send, each with the API's message; nothing when all went through. */
export function Failures({ list }: { list: Outcome[] }) {
  if (!list.length) return null;
  return (
    <ul className="list-disc pl-5 text-red-700">
      {list.map((o) => (
        <li key={o.name}>
          <code>{o.name}</code>: {o.message}
        </li>
      ))}
    </ul>
  );
}
