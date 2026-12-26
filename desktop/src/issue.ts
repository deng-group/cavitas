import { copyText } from "../../web/src/lib/clipboard";
import { invoke } from "./bridge";
import { issueOfAgent, issueOfError, type Issue, type Machine } from "./issue-text";
import { openedPaths } from "./link";
import { hideProblem, lastProblem, onReport } from "./notice";

/** The Report issue card (`spec/desktop/app.md`, "Report an issue"): every word that would be sent, and nothing sent until the person presses. */
const REPOSITORY = "https://github.com/deng-group/cavitas";
/** GitHub refuses a longer address; past it the text goes by the clipboard. */
const LONGEST_ADDRESS = 7000;

const card = document.querySelector<HTMLDialogElement>("#issue")!;
const part = <E extends HTMLElement>(name: string) => card.querySelector<E>(`#issue-${name}`)!;
const title = part<HTMLInputElement>("title"), text = part<HTMLTextAreaElement>("text"), state = part("state");
const send = part<HTMLButtonElement>("send"), close = part<HTMLButtonElement>("close");

function say(words: string, failed = false): void {
  state.textContent = words;
  state.toggleAttribute("data-failed", failed);
}

const written = (): Issue => ({ title: title.value.trim(), text: text.value });

async function openPage(): Promise<void> {
  const { title, text } = written();
  const address = (body: string) => `${REPOSITORY}/issues/new?${new URLSearchParams({ title, body })}`;
  const long = address(text).length > LONGEST_ADDRESS;
  if (long) await copyText(text);
  await invoke("issue_page", { url: address(long ? "" : text) });
  say(long ? "The page is open in your browser. The text is copied: paste it there, then submit." : "The page is open in your browser. Submit it there.");
}

async function submit(): Promise<void> {
  say("Submitting…");
  const { title: named, text: said } = written();
  const url = await invoke<string>("issue_submit", { title: named, text: said });
  say(`Submitted: ${url.replace("https://", "")}`);
  close.textContent = "Close";
  offer("View issue", () => invoke("issue_page", { url }));
}

/** What the card's one filled button does; a second press waits for the first. */
function offer(label: string, act: () => Promise<unknown>): void {
  send.textContent = label;
  send.disabled = false;
  send.onclick = async () => {
    if (!title.value.trim()) { title.focus(); return say("Give it a title.", true); }
    send.disabled = true;
    try {
      await act();
    } catch (error) {
      say(String((error as Error)?.message ?? error), true);
    } finally {
      send.disabled = false;
    }
  };
}

async function show(write: (machine: Machine) => Issue): Promise<Issue> {
  hideProblem();
  title.value = text.value = "";
  close.textContent = "Cancel";
  offer("Submit issue", submit);
  send.disabled = true;
  say("Looking for a GitHub sign-in…");
  if (!card.open) card.showModal();
  const issue = write(await invoke<Machine>("issue_setting"));
  title.value = issue.title;
  text.value = issue.text;
  text.focus();
  text.setSelectionRange(0, 0);
  void invoke<string | null>("issue_login").catch(() => null).then((login) => {
    if (login) {
      say(`GitHub will show it as written by ${login}.`);
      offer("Submit issue", submit);
    } else {
      say("No GitHub sign-in was found on this computer. The page opens in your browser with this text, and you submit it there.");
      offer("Open GitHub", openPage);
    }
  });
  return issue;
}

/** An agent's draft, or the last error, on the card. */
export function showIssue(draft: Partial<Issue>): Promise<Issue> | null {
  const problem = lastProblem();
  if (draft.title || draft.text) return show((machine) => issueOfAgent(draft, machine, openedPaths.values()));
  return problem ? show((machine) => issueOfError(problem, machine, openedPaths.values())) : null;
}

close.onclick = () => card.close();
part("copy").onclick = async () => {
  const { title, text } = written();
  const copied = await copyText(`Submit this as an issue at ${REPOSITORY}/issues, word for word.\n\nTitle: ${title}\n\n${text}`);
  say(copied ? "Copied. Paste it to your agent, which submits it from its own GitHub sign-in." : "The clipboard refused the text.", !copied);
};
onReport(() => { void showIssue({})?.catch((error) => say(String((error as Error)?.message ?? error), true)); });
