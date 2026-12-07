import type { Terminal } from "@xterm/xterm";

export function visibleTerminalText(terminal: Terminal): string {
  const buffer = terminal.buffer.active;
  const top = buffer.viewportY;
  const end = Math.min(top + terminal.rows, buffer.length);
  let text = "";
  for (let row = top; row < end; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    if (row > top && !line.isWrapped) text += "\n";

    const next = buffer.getLine(row + 1);
    let columns = terminal.cols;
    if (next?.isWrapped && next.getCell(0)?.getWidth() === 2) {
      // A wide glyph that cannot fit leaves one empty padding cell before the wrap.
      const last = line.getCell(columns - 1);
      if (last?.getWidth() === 1 && last.getCode() === 0) columns--;
    }
    text += line.translateToString(!next?.isWrapped, 0, columns);
  }
  return text;
}
