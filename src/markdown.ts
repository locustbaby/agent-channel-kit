import type { ChannelBlock, ChannelTableColumn, ChannelTableRow } from "./content.js";

type TableAlignment = "left" | "center" | "right";

function splitTableRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);

  const cells: string[] = [];
  let cell = "";
  let codeTicks = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (char === "\\" && i + 1 < text.length) {
      const next = text[i + 1]!;
      cell += next === "|" ? "|" : `\\${next}`;
      i += 1;
      continue;
    }
    if (char === "`") {
      let run = 1;
      while (text[i + run] === "`") run += 1;
      if (codeTicks === 0) codeTicks = run;
      else if (run === codeTicks) codeTicks = 0;
      cell += "`".repeat(run);
      i += run - 1;
      continue;
    }
    if (char === "|" && codeTicks === 0) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function tableAlignments(line: string): TableAlignment[] | null {
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/u.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function closingFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed[0] === marker[0]
    && trimmed.split("").every((char) => char === marker[0]);
}

/**
 * Converts common Markdown into provider-neutral blocks.
 *
 * GFM tables become native table blocks instead of remaining Markdown text;
 * fenced code blocks are kept intact and never scanned for tables. Everything
 * else stays Markdown for the channel adapter to render.
 */
export function markdownToBlocks(markdown: string): ChannelBlock[] {
  const lines = markdown.split(/\r?\n/u);
  const blocks: ChannelBlock[] = [];
  let paragraph: string[] = [];

  const flushMarkdown = (): void => {
    const text = paragraph.join("\n").trim();
    if (text !== "") blocks.push({ type: "markdown", text });
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    const fence = /^\s*(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence !== null) {
      flushMarkdown();
      const marker = fence[1]!;
      const info = fence[2]!.trim();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !closingFence(lines[i]!, marker)) {
        code.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({
        type: "code",
        text: code.join("\n"),
        ...(info === "" ? {} : { language: info.split(/\s+/u)[0]! }),
      });
      continue;
    }

    const alignments = i + 1 < lines.length ? tableAlignments(lines[i + 1]!) : null;
    if (line.includes("|") && alignments !== null) {
      const headers = splitTableRow(line);
      if (headers.length === alignments.length) {
        let next = i + 2;
        const rows: string[][] = [];
        while (next < lines.length) {
          const rowLine = lines[next]!;
          if (rowLine.trim() === "" || !rowLine.includes("|")) break;
          rows.push(splitTableRow(rowLine));
          next += 1;
        }
        if (rows.length > 0) {
          flushMarkdown();
          const columns: ChannelTableColumn[] = headers.map((header, index) => ({
            key: `c${index}`,
            ...(header === "" ? {} : { label: header }),
            format: "markdown",
            align: alignments[index]!,
          }));
          const tableRows: ChannelTableRow[] = rows.map((row) => {
            const value: Record<string, string> = {};
            for (const [index, column] of columns.entries()) value[column.key] = row[index] ?? "";
            return value;
          });
          blocks.push({ type: "table", columns, rows: tableRows });
          i = next;
          continue;
        }
      }
    }

    paragraph.push(line);
    i += 1;
  }

  flushMarkdown();
  return blocks;
}
