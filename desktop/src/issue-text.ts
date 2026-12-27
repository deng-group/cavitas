/** What a report says, with nothing in it the person did not choose to make public (`spec/desktop/app.md`, "Report an issue"). */
export interface Machine { version: string; system: string; home: string; user: string }
export interface Issue { title: string; text: string }

const PATH = /(^|[\s"'`(=])((?:[A-Za-z]:[\\/]|\\\\|~?[\\/](?=\S))(?:[^:;,\n"'`)]|:(?=[\\/]))*)/g;
const TITLE_LENGTH = 90;

const unnamed = (path: string) => `[file]${/\.[A-Za-z][A-Za-z0-9]{0,9}$/.exec(path)?.[0] ?? ""}`;
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** No path, file name of an open file, user name, account or address. */
export function withoutPrivate(text: string, machine: Machine, files: Iterable<string> = []): string {
  let said = text;
  for (const path of files) {
    for (const name of [path, path.split(/[\\/]/).at(-1)!]) if (name) said = said.replaceAll(name, unnamed(path));
  }
  if (machine.home) said = said.replaceAll(machine.home, "~");
  said = said.replace(PATH, (_, before: string, path: string) => before + unnamed(path));
  said = said.replace(/[\w.+-]+@[\w.-]+/g, "[account]").replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "[address]");
  if (machine.user) said = said.replace(new RegExp(`(?<![\\p{L}\\p{N}])${literally(machine.user)}(?![\\p{L}\\p{N}])`, "giu"), "[user]");
  return said;
}

/** An error quotes what it read in a file: quoted text and decimal numbers go. */
const withoutContents = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, "\"…\"").replace(/`[^`]*`/g, "`…`").replace(/-?\d+\.\d+/g, "…");

const shortened = (title: string) => (title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : title);
const versions = (machine: Machine) => `cavitas ${machine.version} (app), ${machine.system}`;

export function issueOfError(message: string, machine: Machine, files?: Iterable<string>): Issue {
  const said = withoutContents(withoutPrivate(message, machine, files));
  return { title: shortened(said.split(/;|\n/)[0]), text: `${said}\n\n${versions(machine)}` };
}

export function issueOfAgent(draft: Partial<Issue>, machine: Machine, files?: Iterable<string>): Issue {
  const text = withoutPrivate(draft.text ?? "", machine, files), title = withoutPrivate(draft.title ?? "", machine, files);
  return { title: shortened(title || text.split("\n")[0]), text: `${text || title}\n\n${versions(machine)}` };
}
