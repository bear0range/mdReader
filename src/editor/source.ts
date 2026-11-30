function countBefore(sorted: number[], offset: number) {
  let low = 0,
    high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] < offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

// HTML textareas expose LF-only values and UTF-16 selection offsets. Storage and AI
// patches use offsets in the original file, which may mix CRLF, LF and legacy CR.
export class SourceText {
  readonly raw: string;
  readonly display: string;
  private readonly rawCRLF: number[] = [];
  private readonly displayCRLF: number[] = [];

  constructor(raw: string) {
    this.raw = raw;
    this.display = raw.replace(/\r\n?/g, '\n');
    for (const match of raw.matchAll(/\r\n/g)) {
      this.displayCRLF.push(match.index - this.rawCRLF.length);
      this.rawCRLF.push(match.index);
    }
  }
  toRaw(displayOffset: number) {
    return displayOffset + countBefore(this.displayCRLF, displayOffset);
  }
  toDisplay(rawOffset: number) {
    return rawOffset - countBefore(this.rawCRLF, rawOffset);
  }
  edit(next: string, caret: number) {
    if (next === this.display) return this.raw;
    let oldEnd = this.display.length,
      newEnd = next.length;
    // Anchor the suffix at the actual caret so repeated lines are edited at the
    // chosen occurrence even when adjacent lines have different terminators.
    while (newEnd > caret && oldEnd > 0 && next[newEnd - 1] === this.display[oldEnd - 1]) {
      newEnd--;
      oldEnd--;
    }
    let start = 0;
    while (start < oldEnd && start < newEnd && next[start] === this.display[start]) start++;
    const a = this.toRaw(start),
      b = this.toRaw(oldEnd);
    let replacement = next.slice(start, newEnd);
    if (replacement.includes('\n')) {
      const nextBreak = /\r\n|\r|\n/g;
      nextBreak.lastIndex = a;
      const ending =
        nextBreak.exec(this.raw)?.[0] ?? this.raw.match(/(\r\n|\r|\n)[^\r\n]*$/)?.[1] ?? '\n';
      replacement = replacement.replace(/\n/g, ending);
    }
    return this.raw.slice(0, a) + replacement + this.raw.slice(b);
  }
}
