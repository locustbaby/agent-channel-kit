import assert from "node:assert/strict";
import test from "node:test";
import { markdownToBlocks } from "../src/index.js";

test("markdownToBlocks turns GFM tables into native table blocks", () => {
  const blocks = markdownToBlocks([
    "Before",
    "",
    "| Name | Value | Note |",
    "| :--- | ---: | :---: |",
    "| alpha | 12 | `a\\|b` |",
    "| beta | 7 | ok |",
    "",
    "After",
  ].join("\n"));

  assert.deepEqual(blocks, [
    { type: "markdown", text: "Before" },
    {
      type: "table",
      columns: [
        { key: "c0", label: "Name", format: "markdown", align: "left" },
        { key: "c1", label: "Value", format: "markdown", align: "right" },
        { key: "c2", label: "Note", format: "markdown", align: "center" },
      ],
      rows: [
        { c0: "alpha", c1: "12", c2: "`a|b`" },
        { c0: "beta", c1: "7", c2: "ok" },
      ],
    },
    { type: "markdown", text: "After" },
  ]);
});

test("markdownToBlocks does not parse table-like text inside code fences", () => {
  const fence = "````";
  const blocks = markdownToBlocks([
    fence + "md",
    "| not | a table |",
    "| --- | --- |",
    "| because | fenced |",
    fence,
  ].join("\n"));

  assert.deepEqual(blocks, [{
    type: "code",
    language: "md",
    text: "| not | a table |\n| --- | --- |\n| because | fenced |",
  }]);
});

test("markdownToBlocks leaves normal markdown and malformed tables alone", () => {
  const input = "# Title\n\nA paragraph with `code`.";
  assert.deepEqual(markdownToBlocks(input), [{ type: "markdown", text: input }]);
  const malformed = "| a | b |\n| not-a-separator | --- |";
  assert.deepEqual(markdownToBlocks(malformed), [{ type: "markdown", text: malformed }]);
});

test("markdownToBlocks handles empty input", () => {
  assert.deepEqual(markdownToBlocks(""), []);
  assert.deepEqual(markdownToBlocks("\n\n"), []);
});
