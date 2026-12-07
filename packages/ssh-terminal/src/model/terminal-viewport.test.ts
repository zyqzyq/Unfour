// @vitest-environment jsdom
import { Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";
import { visibleTerminalText } from "./terminal-viewport";

it("clips both ends of wrapped lines to the scrolled viewport and preserves wide characters and spaces", async () => {
  const terminal = new Terminal({ cols: 6, rows: 3 });
  try {
    const write = (text: string) => new Promise<void>((done) => terminal.write(text, done));
    await write("hiddenabcde中文\r\n  B  界XYmore\r\ntail\r\nend");
    terminal.scrollToLine(1);
    // The first wide glyph wraps after five ASCII cells. The last visible
    // row also wraps, but its continuation is below the viewport.
    expect(visibleTerminalText(terminal)).toBe("abcde中文\n  B  ");
    expect(terminal.buffer.active.viewportY).toBe(1);
    terminal.scrollToLine(2);
    expect(visibleTerminalText(terminal)).toBe("中文\n  B  界XYmo");
    await write("\x1b[?1049h\x1b[Halt\r\n\r\n  Z");
    expect(visibleTerminalText(terminal)).toBe("alt\n\n  Z");
  } finally {
    terminal.dispose();
  }
});
