const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Text of the page that `docuvia doctor --conflicts=<file>` prints. */
export const CONFLICTS_HTML = {
  TITLE: "Which statement is right?",
  summary: (conflicts: number) =>
    `${count(conflicts, "contradiction", "contradictions")} to settle. An agent found them; both quotes were checked against the files, whether they contradict each other was not.`,
  NONE: "No contradiction whose quotes stand in the files was reported. That does not prove there is none.",
  PERSON: "Only a person can decide",
  CODE: "The repository shows the answer; please confirm",
  RIGHT: "This one is right",
  OTHERS: { neither: "Neither is right", none: "Not a contradiction" },
  COMMENT: "Comment (optional)",
  RESULT: "Your answers",
  RESULT_NOTE:
    "Copy this text to your agent or into an issue. Nothing is sent or saved; closing the page loses it.",
  OPEN: "not answered yet",
  DOWNLOAD: "Download",
  FILE_NAME: "docuvia-answers.md",
  dropped: (n: number) =>
    `${count(n, "report was", "reports were")} left out, because a quote is not in its file`,
} as const;

export const CONFLICTS_HTML_STYLE = `
fieldset { border: 1px solid var(--line); border-radius: .5rem; margin: 1.4rem 0; padding: 1rem; }
legend { font-weight: 600; padding: 0 .4rem; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: 1rem; }
.pair label { display: block; border: 1px solid var(--line); border-radius: .5rem; padding: .8rem; cursor: pointer; }
.pair label:has(:checked) { outline: 3px solid #2f81f7; }
blockquote { margin: .5rem 0; padding: .35rem .6rem; border-left: 3px solid var(--line); overflow-wrap: anywhere; }
.others { display: flex; flex-wrap: wrap; gap: .4rem 1.4rem; margin: .8rem 0; }
input[type=text], textarea { width: 100%; box-sizing: border-box; font: inherit; }
textarea { min-height: 14rem; font: .87em ui-monospace, Consolas, monospace; }
`;

/** Runs in the page: keeps the answer text in step with the choices. */
export const CONFLICTS_HTML_SCRIPT = `
const data = JSON.parse(document.getElementById("data").textContent);
const form = document.querySelector("form");
const result = document.getElementById("result");
const line = (text) => text.replace(/\\s+/g, " ").trim();
const plain = (text) => line(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const quoted = (text) => "\`" + line(text).replace(/\`/g, "'") + "\`";
const place = (q) => plain(q.file) + ":" + q.line;
function answers() {
  return data.conflicts.map((c, i) => {
    const choice = form.elements["choice" + i].value;
    const comment = form.elements["comment" + i].value.trim();
    const said = { a: "Right: " + place(c.a), b: "Right: " + place(c.b), ...data.others }[choice] || data.open;
    return ["## " + (i + 1) + ". " + plain(c.topic), said,
      "- " + place(c.a) + ": " + quoted(c.a.text), "- " + place(c.b) + ": " + quoted(c.b.text),
      ...(comment ? ["Comment: " + plain(comment)] : [])].join("\\n");
  }).join("\\n\\n") + "\\n";
}
const update = () => { result.value = answers(); };
form.addEventListener("input", update);
form.addEventListener("submit", (event) => event.preventDefault());
document.getElementById("download").addEventListener("click", () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([result.value], { type: "text/markdown" }));
  link.download = data.fileName;
  link.click();
});
addEventListener("pageshow", update);
update();
`;
