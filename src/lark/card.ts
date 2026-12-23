import type { ChannelBlock, ChannelImageSource, ChannelTableColumn, ChannelTableRow, ChannelTableCell } from "../content.js";

export interface LarkCardRenderOptions {
  readonly uploadImage: (source: ChannelImageSource) => Promise<string>;
}

/** One element inside a Lark Card JSON 2.0 body. */
export interface LarkCardElement {
  readonly tag: string;
  readonly [key: string]: unknown;
}

/** The Lark-native output produced by the formatter and accepted by LarkChannel. */
export interface LarkCard {
  readonly schema: "2.0";
  readonly config?: Readonly<Record<string, unknown>>;
  readonly body: {
    readonly elements: readonly LarkCardElement[];
  };
}

function codeBlock(text: string, language?: string): string {
  const longestRun = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  const body = text.endsWith("\n") ? text : `${text}\n`;
  return `${fence}${language ?? ""}\n${body}${fence}`;
}

function columnDataType(column: ChannelTableColumn): "text" | "lark_md" | "number" {
  if (column.format === "markdown") return "lark_md";
  if (column.format === "number") return "number";
  return "text";
}

function cellValue(value: ChannelTableCell, column: ChannelTableColumn): string | number {
  if (value === null || value === undefined) return "";
  if (column.format === "number" && typeof value === "number") return value;
  return String(value);
}

function tableElement(
  block: Extract<ChannelBlock, { type: "table" }>,
): LarkCardElement {
  if (block.columns.length === 0) throw new RangeError("A table block needs at least one column");
  if (block.columns.length > 50) throw new RangeError("Lark tables support at most 50 columns");
  const columns = block.columns.map((column) => ({
    name: column.key,
    ...(column.label === undefined ? {} : { display_name: column.label }),
    data_type: columnDataType(column),
    ...(column.align === undefined ? {} : { horizontal_align: column.align }),
  }));
  const rows = block.rows.map((row: ChannelTableRow) => {
    const mapped: Record<string, string | number> = {};
    for (const column of block.columns) mapped[column.key] = cellValue(row[column.key], column);
    return mapped;
  });
  return {
    tag: "table",
    page_size: Math.min(Math.max(rows.length, 1), 10),
    row_height: "auto",
    header_style: { bold: true, background_style: "grey", text_align: "left" },
    columns,
    rows,
  };
}

/**
 * Renders provider-neutral blocks to a Card JSON 2.0 object.
 *
 * Callers own URL fetching and image path validation; this renderer only asks
 * the adapter to upload images that it has already accepted as content input.
 */
export async function renderLarkBlocks(
  blocks: readonly ChannelBlock[],
  options: LarkCardRenderOptions,
): Promise<LarkCard> {
  const elements: LarkCardElement[] = [];
  let tableCount = 0;

  for (const block of blocks) {
    switch (block.type) {
      case "text":
        elements.push({
          tag: "div",
          text: { tag: "plain_text", content: block.text },
        });
        break;
      case "markdown":
        elements.push({ tag: "markdown", content: block.text });
        break;
      case "code":
        elements.push({ tag: "markdown", content: codeBlock(block.text, block.language) });
        break;
      case "table":
        tableCount += 1;
        if (tableCount > 5) throw new RangeError("Lark cards support at most five tables");
        elements.push(tableElement(block));
        break;
      case "keyValue":
        elements.push({
          tag: "div",
          text: {
            tag: "plain_text",
            content: block.items.map((item) => `${item.label}: ${item.value}`).join("\n"),
          },
        });
        break;
      case "divider":
        elements.push({ tag: "hr" });
        break;
      case "image": {
        const imageKey = block.source.type === "key"
          ? block.source.key
          : await options.uploadImage(block.source);
        elements.push({
          tag: "img",
          img_key: imageKey,
          alt: { tag: "plain_text", content: block.alt ?? "" },
          scale_type: "fit_horizontal",
        });
        break;
      }
      default: {
        const unreachable: never = block;
        throw new TypeError(`Unsupported channel block: ${JSON.stringify(unreachable)}`);
      }
    }
  }

  return { schema: "2.0", body: { elements } };
}

export function markdownCard(markdown: string): LarkCard {
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    body: { elements: [{ tag: "markdown", content: markdown }] },
  };
}
