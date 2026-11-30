export interface Cursor {
  source: boolean;
  anchor: number;
  head: number;
}
type Change = {
  at: number;
  removed: string;
  inserted: string;
  before: Cursor;
  after: Cursor;
  group: string;
  time: number;
};
function delta(oldText: string, next: string) {
  let at = 0,
    tail = 0;
  while (at < oldText.length && at < next.length && oldText[at] === next[at]) at++;
  while (
    tail < oldText.length - at &&
    tail < next.length - at &&
    oldText[oldText.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  return {
    at,
    removed: oldText.slice(at, oldText.length - tail),
    inserted: next.slice(at, next.length - tail),
  };
}
function patch(text: string, c: Change, back: boolean) {
  return (
    text.slice(0, c.at) +
    (back ? c.removed : c.inserted) +
    text.slice(c.at + (back ? c.inserted : c.removed).length)
  );
}
export class DocumentHistory {
  value: string;
  private past: Change[] = [];
  private future: Change[] = [];
  constructor(value: string) {
    this.value = value;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  record(next: string, before: Cursor, after: Cursor, group = '') {
    if (this.value === next) return;
    const last = this.past.at(-1),
      time = Date.now();
    let origin = this.value;
    if (
      group &&
      last?.group === group &&
      last.after.source === before.source &&
      (group.startsWith('ime:') ||
        (time - last.time < 500 &&
          before.anchor === before.head &&
          before.head === last.after.head))
    ) {
      this.past.pop();
      origin = patch(this.value, last, true);
      before = last.before;
    }
    this.future = [];
    if (origin !== next) this.past.push({ ...delta(origin, next), before, after, group, time });
    this.value = next;
    let chars = 0;
    for (let i = this.past.length - 1; i >= 0; i--) {
      chars += this.past[i].removed.length + this.past[i].inserted.length;
      if (i < this.past.length - 1 && (chars > 4_000_000 || this.past.length - i > 150)) {
        this.past.splice(0, i + 1);
        break;
      }
    }
  }
  move(back: boolean) {
    const from = back ? this.past : this.future,
      to = back ? this.future : this.past;
    const change = from.pop();
    if (!change) return null;
    this.value = patch(this.value, change, back);
    // A new keystroke after history navigation always starts a fresh group.
    change.group = '';
    to.push(change);
    return { raw: this.value, cursor: back ? change.before : change.after };
  }
}
