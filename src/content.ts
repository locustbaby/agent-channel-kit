/**
 * Provider-neutral message content. Provider adapters render these blocks into
 * their native message/card format and report which block types they support.
 */

export interface ChannelTableColumn {
  readonly key: string;
  readonly label?: string;
  readonly format?: "text" | "markdown" | "number";
  readonly align?: "left" | "center" | "right";
}

export type ChannelTableCell = string | number | boolean | null | undefined;
export type ChannelTableRow = Readonly<Record<string, ChannelTableCell>>;

export type ChannelImageSource =
  | { readonly type: "key"; readonly key: string }
  | { readonly type: "file"; readonly path: string }
  | { readonly type: "bytes"; readonly data: Uint8Array; readonly mimeType?: string };

export interface ChannelKeyValueItem {
  readonly label: string;
  readonly value: string;
}

export type ChannelBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "markdown"; readonly text: string }
  | { readonly type: "code"; readonly text: string; readonly language?: string }
  | {
      readonly type: "table";
      readonly columns: readonly ChannelTableColumn[];
      readonly rows: readonly ChannelTableRow[];
    }
  | { readonly type: "image"; readonly source: ChannelImageSource; readonly alt?: string }
  | { readonly type: "keyValue"; readonly items: readonly ChannelKeyValueItem[] }
  | { readonly type: "divider" };

/**
 * Content accepted by Channel.send / Channel.update.
 *
 * `provider` is an explicit escape hatch for provider-native payloads. Portable
 * callers should use `blocks`; model output must never be trusted as provider JSON.
 */
export type ChannelContent =
  | string
  | { readonly text: string }
  | { readonly markdown: string }
  | { readonly blocks: readonly ChannelBlock[] }
  | { readonly provider: string; readonly data: unknown };
