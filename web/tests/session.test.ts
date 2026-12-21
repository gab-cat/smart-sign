import { describe, expect, test } from "bun:test"
import { cleanSession, inOrder } from "../src/lib/session"

describe("the tabs kept between launches", () => {
  test("nothing kept yet, or a file that isn't ours, means no tabs", () => {
    for (const v of [undefined, null, {}, [], "x", { tabs: "x" }, { tabs: [null, 3, {}, { id: 7 }] }])
      expect(cleanSession(v)).toEqual({ v: 1, tabs: [], active: null, files: false, tries: 0 })
  })
  test("a tab keeps its view, zoom and place, within what the app allows", () => {
    const { tabs, active } = cleanSession({
      tabs: [
        { id: "doc1", view: "pages", scale: 0 },
        { id: "doc2", view: "sideways", scale: 40, place: { page: 7, y: -22 } },
        { id: "doc3", scale: "big", place: { page: -3, y: NaN } },
      ],
      active: "doc2",
    })
    expect(tabs).toEqual([
      { id: "doc1", view: "pages", scale: 0, place: undefined },
      { id: "doc2", view: "sign", scale: 3, place: { page: 7, y: -22 } },
      { id: "doc3", view: "sign", scale: 0, place: { page: 0, y: 0 } },
    ])
    expect(active).toBe("doc2")
  })
  test("one document never gets two tabs", () => {
    expect(cleanSession({ tabs: [{ id: "doc1" }, { id: "doc1" }] }).tabs).toHaveLength(1)
  })
  test("tabs from last time keep their order, and new ones follow in the order they opened", () => {
    const list = [{ n: "c", rank: 2 }, { n: "new1" }, { n: "new2" }, { n: "a", rank: 0 }, { n: "b", rank: 1 }]
    expect(inOrder(list).map((x) => x.n)).toEqual(["a", "b", "c", "new1", "new2"])
  })
})
