// Smart Fill on small forms drawn here, one for each way real forms have caught it out. The real forms
// themselves are in tests/calibrate.ts.
import "./setup"
import { expect, test } from "bun:test"
import type { Any, Anno, SigSet } from "../src/lib/types"
import { testSet } from "./forms"

const { openPdf } = await import("../src/lib/pdf")
const { fillPlaces, layoutOf, planFill } = await import("../src/lib/autofill")
const { fieldsOf } = await import("../src/lib/fields")
const { missingDetails } = await import("../src/lib/missing")
const PDF = (globalThis as Any).PDFLib

/** Draws a page with y counted down from the top, as the app counts it. */
class Sheet {
  static async make(draw: (s: Sheet) => void) {
    const doc = await PDF.PDFDocument.create()
    const s = new Sheet()
    Object.assign(s, { doc, page: doc.addPage([612, 792]), font: await doc.embedFont("Helvetica"), bold: await doc.embedFont("Helvetica-Bold") })
    draw(s)
    return openPdf(new Uint8Array(await doc.save()))
  }
  doc: Any
  page: Any
  font: Any
  bold: Any
  text(x: number, y: number, t: string, size = 10, bold = false) {
    this.page.drawText(t, { x, y: 792 - y, size, font: bold ? this.bold : this.font })
  }
  line(x0: number, x1: number, y: number) {
    this.page.drawLine({ start: { x: x0, y: 792 - y }, end: { x: x1, y: 792 - y }, thickness: 0.7 })
  }
  rise(x: number, y0: number, y1: number) {
    this.page.drawLine({ start: { x, y: 792 - y0 }, end: { x, y: 792 - y1 }, thickness: 0.7 })
  }
  box(x0: number, y0: number, x1: number, y1: number) {
    this.line(x0, x1, y0)
    this.line(x0, x1, y1)
    this.rise(x0, y0, y1)
    this.rise(x1, y0, y1)
  }
  /** Boxes for one character each. */
  cells(x: number, y0: number, y1: number, n: number, w = 15) {
    this.box(x, y0, x + n * w, y1)
    for (let i = 1; i < n; i++) this.rise(x + i * w, y0, y1)
  }
  field(name: string, x: number, y: number, w: number, h = 16) {
    this.doc.getForm().createTextField(name).addToPage(this.page, { x, y: 792 - y - h, width: w, height: h, borderWidth: 0 })
  }
  tick(name: string, x: number, y: number) {
    this.doc.getForm().createCheckBox(name).addToPage(this.page, { x, y: 792 - y - 10, width: 10, height: 10, borderWidth: 0 })
  }
  /** Words slanted by the page rather than the font, as some files draw italics. */
  slanted(x: number, y: number, t: string, size = 10) {
    this.page.drawText(t, { x, y: 792 - y, size, font: this.font, ySkew: PDF.degrees(12) })
  }
}

type Filled = { say: string; x: number; y: number; page: number }
async function fill(draw: (s: Sheet) => void, opts: { set?: Partial<SigSet>; more?: Record<string, string>; side?: string } = {}) {
  const { doc, pages } = await Sheet.make(draw)
  const set = testSet(opts.set)
  for (const [key, value] of Object.entries(opts.more || {})) set.details.push({ key, value })
  const [layout, form] = await Promise.all([layoutOf(pages), fieldsOf(pages, doc)])
  const plan = planFill(layout, form.fields, set, opts.side ?? null)
  const { items, places } = fillPlaces(plan, layout, set, [], form.fields)
  const annos = items.map((a, i) => ({ ...a, id: i }) as Anno)
  const got: Filled[] = items.map((a) => ({ say: a.type === "text" ? a.text : a.type === "sig" ? `(${a.slot})` : a.type, x: Math.round(a.x), y: Math.round(a.y), page: a.page }))
  return {
    got,
    /** The answers alone, in reading order. */
    says: [...got].sort((a, b) => a.y - b.y || a.x - b.x).map((g) => g.say),
    at: (say: string) => got.find((g) => g.say === say),
    places: places.length,
    again: fillPlaces(plan, layout, set, annos, form.fields).items.length,
    sides: plan.parties,
    missing: missingDetails(plan, layout, set, { annos }, form.fields),
  }
}

const NAME = "Alex R. Santos"
const signBlock = (s: Sheet, x: number, y: number, head: string) => {
  s.text(x, y, head, 10, true)
  ;["By:", "Name:", "Title:", "Date:"].forEach((t, i) => {
    s.text(x, y + 34 + i * 26, t)
    s.line(x + 34, x + 200, y + 36 + i * 26)
  })
}

// ---------- Whose place it is ----------

test("asks which side of a contract to sign, and signs neither until told", async () => {
  const draw = (s: Sheet) => {
    s.text(72, 90, "This Agreement is made between the Client and the Contractor named below, who agree to its terms.")
    signBlock(s, 72, 400, "CLIENT:")
    signBlock(s, 330, 400, "CONTRACTOR:")
  }
  const open = await fill(draw)
  expect(open.sides.ask?.map((x) => x.name)).toEqual(["Client", "Contractor"])
  expect(open.says).toEqual([])

  const right = await fill(draw, { side: "contractor" })
  expect(right.says).toHaveLength(4)
  expect(right.got.every((g) => g.x > 330)).toBe(true)

  const left = await fill(draw, { side: "client" })
  expect(left.got.every((g) => g.x < 300)).toBe(true)

  const none = await fill(draw, { side: "" })
  expect(none.sides.ask).toBeNull()
  expect(none.says).toEqual([])
})

test("takes the side picked last time, and says it's a guess", async () => {
  const draw = (s: Sheet) => {
    signBlock(s, 72, 400, "CLIENT:")
    signBlock(s, 330, 400, "CONTRACTOR:")
  }
  const { sides, got } = await fill(draw, { set: { sides: ["tenant", "contractor", "client"] } })
  expect(sides.side).toMatchObject({ id: "contractor", guess: true })
  expect(got.every((g) => g.x > 330)).toBe(true)
})

test("takes the side with the signer's own name over it", async () => {
  const { sides, got } = await fill((s) => {
    signBlock(s, 72, 400, "Bluebird Holdings")
    signBlock(s, 330, 400, "Northwind Studio")
  })
  expect(sides.ask).toBeNull()
  expect(sides.side?.guess).toBe(false)
  expect(got.length).toBeGreaterThan(2)
  expect(got.every((g) => g.x > 330)).toBe(true)
})

test("reads the side from a possessive with a curly apostrophe", async () => {
  const draw = (s: Sheet) => {
    s.text(72, 300, "Landlord’s Signature: ______________________")
    s.text(330, 300, "Tenant’s Signature: ______________________")
  }
  // Anybody can be either, so it asks.
  const open = await fill(draw)
  expect(open.sides.ask?.map((x) => x.name)).toEqual(["Landlord", "Tenant"])
  expect(open.says).toEqual([])
  const mine = await fill(draw, { side: "tenant" })
  expect(mine.says).toEqual(["(signature)"])
  expect(mine.got[0].x).toBeGreaterThan(400)
  const other = await fill(draw, { side: "landlord" })
  expect(other.says).toEqual(["(signature)"])
  expect(other.got[0].x).toBeLessThan(300)
})

test("leaves the office's part, the witness and the approver empty", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Employee name: ______________________")
    s.text(72, 130, "Signature: ______________________")
    s.text(330, 130, "Date: ______________")
    s.text(72, 200, "Witnessed by:")
    s.text(72, 230, "Name: ______________________")
    s.text(72, 260, "Signature: ______________________")
    s.box(60, 330, 552, 352)
    s.text(240, 345, "FOR HR USE ONLY", 10, true)
    s.text(72, 380, "Received by: ______________________")
    s.text(72, 410, "Signature: ______________________")
    s.text(330, 410, "Date: ______________")
  })
  expect(got).toHaveLength(3)
  expect(got.every((g) => g.y < 140)).toBe(true)
})

test("leaves the employer's part of a form for an employee empty", async () => {
  const strip = (s: Sheet, y: number, t: string) => {
    s.box(36, y, 576, y + 16)
    s.text(230, y + 12, t, 9, true)
  }
  const row = (s: Sheet, y: number) => {
    s.box(36, y, 306, y + 34)
    s.text(40, y + 10, "Name", 8)
    s.box(306, y, 576, y + 34)
    s.text(310, y + 10, "Phone number", 8)
  }
  const { got } = await fill((s) => {
    strip(s, 80, "Part I - Employee Information")
    row(s, 96)
    strip(s, 130, "Part II - Employer Information (Present)")
    row(s, 146)
  })
  expect(got.map((g) => g.say)).toEqual([NAME, "0917 555 0148"])
  expect(got.every((g) => g.y < 130)).toBe(true)
})

test("leaves a spouse's details empty, and goes on with the signer's after them", async () => {
  const { got } = await fill((s) => {
    s.box(36, 80, 576, 110)
    s.text(40, 90, "Your name", 8)
    s.box(36, 110, 576, 140)
    s.text(40, 120, "Spouse's name", 8)
    s.box(36, 140, 576, 170)
    s.text(40, 150, "Email address", 8)
  })
  expect(got.map((g) => g.say)).toEqual([NAME, "alex.santos@example.com"])
})

test("a numbered section says whose its lettered questions are", async () => {
  const { got } = await fill((s) => {
    const section = (y: number, no: number, title: string) => {
      s.box(36, y, 306, y + 44)
      s.text(40, y + 10, `${no}. ${title}`, 8, true)
      s.text(40, y + 20, `${no}a. Name`, 8)
      s.box(36, y + 44, 306, y + 74)
      s.text(40, y + 54, `${no}b. Email address`, 8)
    }
    section(80, 4, "Applicant")
    section(154, 5, "Authorized Individual")
  })
  expect(got.map((g) => g.say)).toEqual([NAME, "alex.santos@example.com"])
  expect(got.every((g) => g.y < 154)).toBe(true)
})

test("the title of a signatory goes with that signature", async () => {
  const { got } = await fill((s) => {
    s.line(72, 260, 300)
    s.text(110, 311, "Employee's signature", 8)
    s.line(72, 260, 420)
    s.text(110, 431, "Employer's signature", 8)
    s.line(320, 480, 412)
    s.text(350, 423, "Title of signatory", 8)
  }, { side: "employee" })
  expect(got.map((g) => g.say)).toEqual(["(signature)"])
  expect(got[0].y).toBeLessThan(300)
})

// ---------- What is a place ----------

test("a row of signatures by people the rules don't know is still theirs", async () => {
  const { got } = await fill((s) => {
    for (const [x, who] of [[72, "Resident Signature"], [320, "Management, as Agent for Landlord"]] as const) {
      s.line(x, x + 150, 400)
      s.text(x, 412, who, 9)
      s.line(x + 165, x + 220, 400)
      s.text(x + 165, 412, "Date", 9)
    }
    s.line(72, 222, 470)
    s.text(72, 482, "Guarantor Signature", 9)
    s.line(237, 292, 470)
    s.text(237, 482, "Date", 9)
  }, { side: "tenant" })
  expect(got).toHaveLength(2)
  expect(got.every((g) => g.x < 300 && g.y < 412)).toBe(true)
})

test("two copies of a form side by side are both signed", async () => {
  const copy = (s: Sheet, x: number) => {
    const rows = ["Leave request", "Reason for leave", "Days requested", "Balance left", "Remarks", "Attachments", "Reference", "Policy section", "Instructions", "Copy for filing", "Form HR-6"]
    rows.forEach((t, i) => s.text(x, 60 + i * 18, t, 9))
    s.text(x, 300, "Name: ____________________")
    s.line(x, x + 150, 360)
    s.text(x, 372, "Employee signature", 9)
  }
  const { got } = await fill((s) => {
    s.page.setSize(792, 612)
    const text = s.text.bind(s)
    // The page is 612 tall here.
    s.text = (x, y, t, size, bold) => text(x, y + 180, t, size, bold)
    s.line = (x0, x1, y) => s.page.drawLine({ start: { x: x0, y: 612 - y }, end: { x: x1, y: 612 - y }, thickness: 0.7 })
    copy(s, 40)
    copy(s, 436)
  })
  expect(got.filter((g) => g.say === "(signature)")).toHaveLength(2)
  expect(got.filter((g) => g.say === NAME)).toHaveLength(2)
})

const contact = (s: Sheet, y: number, head: string) => {
  s.text(72, y, head, 11, true)
  s.text(72, y + 20, "Name: ______________________________")
  s.text(72, y + 40, "Phone: ____________________   Email: ____________________")
  s.text(72, y + 60, "Address: ______________________________")
}

test("a second set of contact details is somebody else's", async () => {
  const { got } = await fill((s) => {
    contact(s, 100, "Details")
    contact(s, 200, "Clinic the records come from")
    contact(s, 360, "Where they go")
    s.text(72, 640, "Patient signature: ____________________")
  })
  expect(got).toHaveLength(5)
  expect(got.filter((g) => g.y > 180).map((g) => g.say)).toEqual(["(signature)"])
})

test("a second copy of an agreement has the same sides", async () => {
  const draw = (s: Sheet) => {
    for (const page of [0, 1]) {
      if (page) s.page = s.doc.addPage([612, 792])
      s.text(72, 90, "This agreement takes effect when both parties below have signed it.")
      signBlock(s, 72, 400, "")
      signBlock(s, 330, 400, "CONTRACTOR:")
    }
  }
  const { sides } = await fill(draw)
  expect(sides.ask).toHaveLength(2)
  const { got } = await fill(draw, { side: sides.ask![0].id })
  expect(got.filter((g) => g.say === "(signature)").map((g) => [g.page, g.x < 300])).toEqual([[0, true], [1, true]])
})

test("a parent signs only for somebody under 18", async () => {
  const { got, sides } = await fill((s) => {
    s.text(72, 100, "Signature: ______________________________")
    s.text(72, 130, "Printed name: ______________________________")
    s.text(72, 180, "If the participant is under age 18, a parent or guardian must sign as follows:")
    s.text(72, 210, "Signature: ______________________________")
    s.text(72, 240, "Printed name: ______________________________")
  })
  expect(sides.ask).toBeNull()
  expect(got).toHaveLength(2)
  expect(got.every((g) => g.y < 135)).toBe(true)
})

test("the date beside a name that isn't the signer's stays empty", async () => {
  const { got } = await fill((s) => {
    for (const [y, who] of [[400, "[Name of Seller]"], [440, "[Name of Buyer]"]] as const) {
      s.line(72, 230, y)
      s.text(72, y + 11, who, 9)
      s.text(300, y, "Date: ______________")
    }
  })
  expect(got).toEqual([])
})

test("two columns under a pair of names go on as two columns", async () => {
  const { sides, got } = await fill((s) => {
    s.text(60, 100, "Contact information", 10, true)
    s.text(320, 100, "Project Lead", 10, true)
    s.text(60, 130, "Name: ____________________")
    s.text(320, 130, "Name: ____________________")
    s.text(60, 150, "Phone: ____________________")
    s.text(320, 150, "Signature: ____________________")
    s.text(60, 220, "Contractor", 10, true)
    s.text(60, 250, "Name: ____________________")
    s.text(60, 270, "Signature: ____________________")
  })
  expect(sides.ask?.map((x) => x.name)).toEqual(["Project Lead", "Contractor"])
  expect(got).toEqual([])
})

test("a table's columns for children stay empty", async () => {
  const { got } = await fill((s) => {
    s.text(200, 100, "First child", 10, true)
    s.text(330, 100, "Second child", 10, true)
    ;["Last name", "Date of birth"].forEach((t, i) => {
      s.text(60, 124 + i * 30, t)
      s.box(190, 112 + i * 30, 300, 130 + i * 30)
      s.box(320, 112 + i * 30, 430, 130 + i * 30)
    })
  }, { more: { "Date of birth": "March 14, 1992" } })
  expect(got).toEqual([])
})

test("another person's number beside their name isn't the signer's", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Decedent's name ____________________   Social security number ______________")
    s.text(72, 140, "Your name ____________________   Your social security number ______________")
  }, { more: { SSN: "123-45-6789" } })
  expect(got.map((g) => g.say).sort()).toEqual(["123-45-6789", NAME])
  expect(got.every((g) => g.y > 120)).toBe(true)
})

test("a title with nothing about a person near it isn't a job title", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Title: ______________________________")
    s.text(72, 124, "The parties want to work together on the project named above, on the terms that follow in this document.")
    s.text(72, 400, "Name: ______________________")
    s.text(72, 426, "Title: ______________________")
  })
  expect(got.map((g) => g.say)).toEqual([NAME, "Product Designer"])
})

test("words about signing aren't a place to sign", async () => {
  const { got } = await fill((s) => {
    s.text(200, 60, "SAMPLE - NOT FOR SIGNATURE", 12, true)
    s.line(72, 540, 66)
    s.text(72, 120, "Sign and date this form, then return it to the address on the back.")
    s.line(72, 540, 126)
    s.text(72, 160, "Name of school: ______________________")
    s.text(72, 190, "Do you have a phone number?")
  })
  expect(got).toEqual([])
})

test("a caption goes with the line over it, and a label with the line under it", async () => {
  const over = await fill((s) => {
    s.line(72, 300, 200)
    s.text(72, 211, "Name", 9)
    s.line(72, 300, 240)
    s.text(72, 251, "Email address", 9)
  })
  expect(over.at(NAME)!.y).toBeLessThan(200)
  expect(over.at("alex.santos@example.com")!.y).toBeLessThan(240)

  const under = await fill((s) => {
    s.text(72, 200, "Name", 9)
    s.line(72, 300, 220)
    s.text(72, 240, "Email address", 9)
    s.line(72, 300, 260)
  })
  expect(under.at(NAME)!.y).toBeGreaterThan(200)
  expect(under.at("alex.santos@example.com")!.y).toBeGreaterThan(240)
})

test("a column to list things in isn't one answer", async () => {
  const { got } = await fill((s) => {
    for (let r = 0; r < 5; r++) for (const [a, b] of [[36, 236], [236, 406], [406, 576]]) s.box(a, 100 + r * 22, b, 122 + r * 22)
    s.text(110, 114, "Name", 9, true)
    s.text(290, 114, "Position", 9, true)
    s.text(470, 114, "Signature", 9, true)
  })
  expect(got).toEqual([])
})

test("small captions beside a big Sign Here are read at their own size", async () => {
  const { at } = await fill((s) => {
    s.text(36, 206, "Here", 12, true)
    s.line(91, 576, 200)
    s.line(91, 576, 224)
    s.text(93, 206, "Your signature", 7)
    s.rise(259, 200, 224)
    s.text(263, 206, "Date", 7)
    s.rise(330, 200, 224)
    s.text(334, 206, "Your occupation", 7)
    s.rise(576, 200, 224)
  })
  expect(at("(signature)")!.x).toBeLessThan(200)
  expect(at("Product Designer")!.x).toBeGreaterThan(330)
})

test("tick boxes aren't typed in", async () => {
  const { says } = await fill(
    (s) => {
      s.box(36, 100, 300, 140)
      s.text(40, 110, "Sex", 8)
      s.box(44, 118, 52, 126)
      s.text(56, 126, "Male", 8)
      s.box(94, 118, 102, 126)
      s.text(106, 126, "Female", 8)
    },
    { more: { Sex: "Female" } }
  )
  expect(says).toEqual([])
})

// ---------- How it's written ----------

test("letter boxes take one character each, in groups", async () => {
  const more = { "Social Security number": "123-45-6789", "Date of birth": "March 14, 1992" }
  const { says } = await fill(
    (s) => {
      s.text(72, 94, "Social security number", 8)
      s.cells(72, 100, 122, 3)
      s.cells(140, 100, 122, 2)
      s.cells(193, 100, 122, 4)
      s.text(72, 154, "Date of birth (MMDDYYYY)", 8)
      s.cells(72, 160, 182, 8)
    },
    { more }
  )
  expect(says).toEqual(["123", "45", "6789", "03141992"])
})

test("a date line cut by slashes takes the month, the day and the year", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Signature: ______________________")
    s.text(330, 100, "Date (mm/dd/yyyy): ____ /____ /______")
  })
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, "0")
  expect(got.filter((g) => g.say !== "(signature)").map((g) => g.say)).toEqual([two(now.getMonth() + 1), two(now.getDate()), String(now.getFullYear())])
})

test("a number's three blanks each take their part", async () => {
  const { says } = await fill((s) => s.text(72, 100, "Social Security Number: ______ - ____ - ________"), { more: { SSN: "123-45-6789" } })
  expect(says).toEqual(["123", "45", "6789"])
})

test("headings in one strip are answered in the boxes under them", async () => {
  const { got } = await fill((s) => {
    s.box(60, 100, 500, 118)
    s.text(80, 113, "First name")
    s.text(300, 113, "Last name")
    s.box(60, 118, 280, 138)
    s.box(280, 118, 500, 138)
    s.text(70, 160, "End of form")
  })
  expect(got.map((g) => [g.say, g.y > 116, g.x < 280])).toEqual([["Alex", true, true], ["Santos", true, false]])
})

const today = (order: "mdy" | "dmy") => {
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, "0")
  const [m, d] = [two(now.getMonth() + 1), two(now.getDate())]
  return [...(order === "mdy" ? [m, d] : [d, m]), String(now.getFullYear())]
}

test("a box drawn a little way from its label is its answer", async () => {
  const { got } = await fill((s) => {
    s.text(60, 214, "Your signature")
    s.box(200, 196, 360, 224)
    s.text(400, 214, "Date")
    s.box(440, 200, 550, 220)
    s.text(60, 254, "Partner's signature")
    s.box(200, 236, 360, 264)
  })
  expect(got).toHaveLength(2)
  expect(got.every((g) => g.x >= 200 && g.y < 230)).toBe(true)
})

test("a date goes between the slashes drawn in its box", async () => {
  const { got } = await fill((s) => {
    s.text(60, 100, "Date")
    s.box(100, 86, 220, 106)
    for (const x of [135, 175]) s.page.drawLine({ start: { x, y: 792 - 103 }, end: { x: x + 5, y: 792 - 90 }, thickness: 0.7 })
  })
  expect(got.map((g) => g.say)).toEqual(today("mdy"))
  expect(got[1].x).toBeGreaterThan(139)
  expect(got[2].x).toBeGreaterThan(179)
})

test("Day, Month and Year over a date's boxes set the order", async () => {
  const { got } = await fill((s) => {
    s.text(60, 100, "Date")
    s.text(60, 114, "Day", 9)
    s.text(92, 114, "Month", 9)
    s.text(124, 114, "Year", 9)
    s.cells(60, 118, 134, 8)
  })
  expect(got.map((g) => g.say)).toEqual([today("dmy").join("")])
})

test("a blank too short for the answer is left alone", async () => {
  const { got } = await fill((s) => {
    s.box(60, 80, 550, 300)
    s.text(72, 100, "Name of community: Campus Crossings")
    s.text(480, 100, "Date:")
    s.line(508, 526, 102)
  })
  expect(got).toEqual([])
})

test("a caption over the next part's border goes with the line over it", async () => {
  const { got } = await fill((s) => {
    s.line(100, 370, 400)
    s.text(104, 408, "Signature of beneficial owner", 7)
    s.line(380, 560, 400)
    s.text(450, 408, "Date", 7)
    s.line(40, 570, 412)
    s.text(44, 424, "Part IV   Withholding Agent Acceptance and Certification", 10, true)
    s.text(44, 444, "Name", 7)
    s.field("Text9", 44, 448, 300)
  })
  expect(got.map((g) => g.say)[0]).toMatch(/^[A-Z][a-z]+ \d+, \d{4}$/)
  expect(got).toHaveLength(2)
  expect(got.every((g) => g.y < 400)).toBe(true)
})

test("slanted words are read like any others", async () => {
  const { says } = await fill((s) => s.slanted(72, 100, "Full name: ______________________"))
  expect(says).toEqual([NAME])
})

test("an address is split where the form splits it", async () => {
  const { says } = await fill((s) => {
    s.text(72, 100, "Address: ______________________________")
    s.text(72, 130, "City: ________________")
    s.text(260, 130, "ZIP code: __________")
  })
  expect(says).toEqual(["18 Mabini Street", "Quezon City", "1100"])

  const whole = await fill((s) => s.text(72, 100, "Address: ____________________________________________"))
  expect(whole.says).toEqual(["18 Mabini Street, Quezon City 1100"])
})

test("one address goes under home, not business, when a form has both", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Home address: ______________________________________________")
    s.text(72, 130, "Business address: ______________________________________________")
  })
  expect(got).toHaveLength(1)
  expect(got[0].y).toBeLessThan(105)
})

test("a value too long for its box isn't written over the next one", async () => {
  const { got } = await fill((s) => {
    s.text(72, 96, "Phone number", 8)
    s.box(72, 100, 104, 118)
    s.box(120, 100, 260, 118)
  })
  expect(got.every((g) => g.x >= 120)).toBe(true)
})

test("form fields are filled by the words beside them", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Full name")
    s.field("Text1", 140, 88, 200)
    s.text(72, 130, "Employer's name")
    s.field("Text2", 170, 118, 200)
    s.text(72, 160, "Mailing address (if different)")
    s.field("Text3", 220, 148, 200)
  })
  expect(got.map((g) => g.say)).toEqual([NAME])
})

test("a field's label can take two lines, and a tick box's words aren't one", async () => {
  const { got } = await fill((s) => {
    s.text(72, 100, "Signature of")
    s.text(72, 111, "person claiming")
    s.field("Text1", 160, 92, 180, 24)
    s.tick("Mobile", 160, 150)
    s.text(173, 159, "Mobile")
    s.field("Text2", 160, 164, 180)
    s.text(72, 210, "Your previous address")
    s.field("Your address", 200, 198, 200)
  })
  expect(got.map((g) => g.say)).toEqual(["(signature)"])
})

test("a table's numbered fields aren't one person's details", async () => {
  const { got } = await fill((s) => {
    for (let i = 1; i < 5; i++) {
      s.field("Name" + i, 72, 80 + i * 40, 150)
      s.field("Address" + i, 240, 80 + i * 40, 150)
    }
  })
  expect(got).toEqual([])
})

test("running it again adds nothing", async () => {
  const { got, again } = await fill((s) => {
    s.text(72, 100, "Name: ______________________")
    s.text(330, 100, "Email: ______________________")
    s.line(72, 260, 200)
    s.text(72, 211, "Signature over printed name", 9)
    s.line(330, 480, 200)
    s.text(330, 211, "Date", 9)
  })
  expect(got).toHaveLength(5)
  expect(again).toBe(0)
})

// ---------- What it asks for ----------

test("names the details a form asks for that the set doesn't have", async () => {
  const { missing } = await fill((s) => {
    s.text(72, 100, "Name: ______________________")
    s.text(72, 130, "Date of birth: ______________________")
    s.text(72, 160, "SSN: ______________________")
    s.text(72, 190, "Project name: ______________________")
    s.text(72, 220, "Spouse's name: ______________________")
    s.text(72, 250, "If other, please specify: ______________________")
  })
  expect(missing).toEqual(["Date of birth", "Social Security number", "Project name"])
})

test("doesn't offer to save a label that means nothing outside the form", async () => {
  const { missing } = await fill((s) => {
    for (const [i, t] of ["PASSPORT NUMBER:", "Number:", "Amount paid:", "This authorizes:", "Reason for leaving:"].entries()) s.text(72, 100 + i * 30, `${t} ______________________`)
  })
  expect(missing).toEqual(["Passport number"])
})
