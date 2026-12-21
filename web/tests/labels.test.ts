// What printed labels ask for. Every label here is from a real form or agreement.
import "./setup"
import { describe, expect, test } from "bun:test"
import type { SigSet } from "../src/lib/types"

const { askOf, askOfTip, detailFor, forCells, readDate, splitAddress, headingOf, splitName } = await import("../src/lib/labels")
const { testSet } = await import("./forms")

const set = testSet()
/** "signature", "name+jobTitle", with "@role" when the label says whose. */
const read = (label: string, s: SigSet = set) => {
  const a = askOf(label, s)
  return a ? a.kinds.join("+") + (a.role ? "@" + a.role.id : "") : null
}

describe("what a label asks for", () => {
  const cases: [string, string | null][] = [
    // Word writes curly apostrophes.
    ["Tenant’s Signature", "signature@tenant"],
    ["Landlord’s Signature:", "signature@landlord"],
    ["Today’s Date (mm/dd/yyyy)", "date"],
    // Signing
    ["(Signature)", "signature"],
    ["BY:", "signature"],
    ["Signature of Employee", "signature@employee"],
    ["Signature of Employer or Authorized Representative", "signature@employer"],
    ["Signature over printed name", "signatureOverName"],
    ["Employee Signature over Printed Name", "signatureOverName@employee"],
    ["Present Employer/Authorized Agent Signature over Printed Name", "signatureOverName@employer"],
    ["(EMPLOYER’s Signature over Printed Name)", "signatureOverName@employer"],
    ["Parent or Guardian's Signature/Date", "signature+date@guardian"],
    ["Signature/Date", "signature+date"],
    ["SIGNATURE (Parent or Legal Guardian):", "signature@guardian"],
    ["Contractor’s Signature:", "signature@contractor"],
    ["Initials:", "initials"],
    // Names
    ["Name (Printed)", "name"],
    ["Print Name:", "name"],
    ["(Name – Please print)", "name"],
    ["1 Name of entity/individual", "name@signer"],
    ["Name of individual who is the beneficial owner", "name@signer"],
    ["Print name of signer", "name@signer"],
    ["Tenant Name(s):", "name@tenant"],
    ["Name of Employer:", "name@employer"],
    ["Name/Title", "name+jobTitle"],
    ["Last Name (Family Name)", "lastName"],
    ["(a) First name", "firstName"],
    ["Employee's Name (Last Name, First Name, Middle Name)", "name@employee"],
    ["Father's name", "name@family"],
    // Contact
    ["Employee’s Telephone Number", "phone@employee"],
    ["MOBILE/CELLPHONE NUMBER", "phone"],
    ["Contact Number/s:", "phone"],
    ["PHONE NO.:", "phone"],
    ["E-MAIL ADDRESS", "email"],
    ["14. E-MAIL ADDRESS", "email"],
    ["Address (Street Number and Name)", "address"],
    ["HOME ADDRESS", "address"],
    ["Company Name:", "company"],
    ["Position/Designation", "jobTitle"],
    ["Employee ID:", "employeeNumber"],
    ["EMPLOYEE NUMBER", "employeeNumber"],
    // Not the signer's details, or not something to guess
    ["Date of birth", "birthDate"],
    ["Date of publication", null],
    ["Expiration Date (if any)", null],
    ["Effective Date", null],
    ["Name and Address School/College/University", null],
    ["Name of school", null],
    ["Document Title 1", null],
    ["and address", null],
    ["Name of sponsoring entity", null],
    ["Date by when Freelance Worker will submit the list of services", null],
    ["Name of Business for Freelance Worker", "company@contractor"],
    ["Hiring Party Signature:", "signature@client"],
    ["Signature of Training Officer", "signature@office"],
    ["Signature of Appointee", "signature@applicant"],
    ["Signature of custodial parent revoking the release of claim", "signature@other"],
    ["6 Employer's or payer's TIN (if known)", "tin@employer"],
    ["2. NAME: (Last)", "lastName"],
    ["Authorizing Signature of Parent/Legal Guardian", "signature@guardian"],
    ["9e. ZIP + 4", "zip"],
    ["14a. Signature of CMRA or Authorized Employee", "signature@representative"],
    ["Employer/Company Representative Signature:", "signature@employer"],
    ["Signature of withholding agent", "signature@employer"],
    ["Signature of person claiming", "signature@signer"],
    ["Partner’s signature", "signature@family"],
    ["Decedent’s name", "name@family"],
    ["Signature/Stamp", "signature@office"],
    ["Guarantor Signature*", "signature@guarantor"],
    ["Tenant #2 Signature", "signature@other"],
    ["Parent or guardian's signature (if under 18)", "signature@guardian"],
    ["Principal Tenant Signature", "signature@tenant"],
    ["AUTHORIZED SIGNATORY signature", "signature@representative"],
    ["Advisor Signature:", "signature@approver"],
    ["Administrator/School Counselor Name:", "name@approver"],
    ["SSN/TIN", "tin"],
    ["Social Security Number (SSN) or Taxpayer Identification Number (TIN)", "tin"],
    ["Fax No.", "fax"],
    ["Social security number", "ssn"],
    ["Department of the Treasury", null],
    ["Title (Mr/Mrs/Ms)", null],
    ["SAMPLE – NOT FOR SIGNATURE", null],
    ["Signature Page Follows", null],
    ["The Contractor shall provide the services by the date signed", null],
  ]
  for (const [label, want] of cases) test(label, () => expect(read(label)).toBe(want))
})

test("details of the person's own", () => {
  const own = testSet({ details: [["Home phone", "1"], ["Work phone", "2"], ["Badge number", "3"], ["TIN", "4"], ["Position", "5"]].map(([key, value]) => ({ key, value })) })
  const value = (label: string) => askOf(label, own)?.kinds.map((k) => detailFor(own, k)).join("|")
  expect(value("Work phone")).toBe("2")
  expect(value("Phone")).toBe("1")
  expect(value("Badge No.")).toBe("3")
  expect(value("Tax Identification Number")).toBe("4")
  expect(value("Job title")).toBe("5")
})

describe("form field tooltips", () => {
  const tip = (t: string) => {
    const a = askOfTip(t, set)
    return a ? a.kinds.join("+") + (a.role ? "@" + a.role.id : "") : null
  }
  const cases: [string, string | null][] = [
    ["Section 1., Enter Employee's E-mail Address.", "email@employee"],
    ["Section 1., Enter Address (Street Number and Name).", "address"],
    ["Participant Signature entry box", "signature@participant"],
    ["Participant Signature Date entry box", "date@participant"],
    ["Guardian’s Phone Number entry box", "phone@guardian"],
    ["Date (mm/dd/yyyy) List date certification requested", null],
    ["Section 1., Enter Date of Birth as 2-digit Month, 2-digit Day, and 4-digit Year.", "birthDate"],
    ["Health Care Provider’s name: (Print)", "name@physician"],
    ["Cornell Signature Date", null],
    ["Part 4. Information About Client (Applicant, Petitioner, or Requestor). 2. Enter Name of Entity.", null],
    ["Part A. Name of family member. Enter first family member's last name, first name, and middle initial.", "name@family"],
    ["Enter the name of the other insurance the enrollee has.", null],
    ["Subject of Record. 6. Additional Names Used. A. Additional Name 1. Enter Family Name (Last Name).", null],
    ["Subject of Record. 9. Subject of Record's Father. Enter Family Name (Last Name).", "lastName@family"],
    ["10. A. Name of Person. Last Name. 18 characters max.", null],
    ["Credit Card Information. Credit Card Expiration Date. Enter the date as 2 digit for Month and 4 digits for Year.", null],
    ["Fax No:_Accounts Contact:", null],
    ["undefined", null],
  ]
  for (const [label, want] of cases) test(label, () => expect(tip(label)).toBe(want))
})

describe("headings over someone else's part", () => {
  const cases: [string, string | null][] = [
    ["COMPANY:", "company"],
    ["Landlord", "landlord"],
    ["FOR THE EMPLOYER", "employer"],
    ["Noted by:", "approver"],
    ["RECEIVED & PROCESSED BY", "approver"],
    ["PART II - TO BE FILLED OUT BY SSS", "office"],
    ["For IRS Use Only", "office"],
    ["Employers Only", "office"],
    ["CONFORME:", "signer"],
    ["2.6 Details of tenant’s representative (if any)", "representative"],
    ["Withholding Agent Acceptance and Certification", "employer"],
    ["Provider: (Who is releasing the information)", "physician"],
    ["Release Records To:", "other"],
    ["Trade Credit References:", "family"],
    ["Referee 2", "family"],
    ["Person to contact in case of an emergency:", "family"],
    ["Mail to:", null],
    ["First child", "family"],
    ["Second person", "family"],
    ["Terms and conditions", null],
    ["The tenant agrees to pay the landlord", null],
  ]
  for (const [text, want] of cases) test(text, () => expect(headingOf(text)?.role.id ?? null).toBe(want))
})

describe("values", () => {
  test("names split only when there is one way to read them", () => {
    expect(splitName("Alex R. Santos")).toEqual({ first: "Alex", middle: "R.", last: "Santos" })
    expect(splitName("Maria dela Cruz")).toEqual({ first: "Maria", middle: "", last: "dela Cruz" })
    expect(splitName("Sam Lee Jr.")).toEqual({ first: "Sam", middle: "", last: "Lee Jr." })
    expect(splitName("Juan Miguel Santos")).toBeNull()
    expect(splitName("Cher")).toBeNull()
  })
  test("last name first when the form asks for it", () => {
    const a = askOf("Name (Last, First, Middle Initial)", set)!
    expect(detailFor(set, "name", a)).toBe("Santos, Alex R.")
  })
  test("a date follows the format the form prints", () => {
    const a = askOf("Date (MM-DD-YYYY)", set)!
    expect(detailFor(set, "date", a)).toMatch(/^\d\d-\d\d-\d{4}$/)
    expect(detailFor(set, "date", askOf("Date", set)!)).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/)
  })
  test("character boxes take digits, and never half a value", () => {
    expect(forCells("December 21, 2026", "date", [8], set)![0]).toMatch(/^\d{8}$/)
    expect(forCells("December 21, 2026", "date", [2, 2, 4], set)!.map((x) => x.length)).toEqual([2, 2, 4])
    expect(forCells("December 21, 2026", "date", [4], set)).toBeNull()
    expect(forCells("0917 555 0148", "phone", [11], set)).toEqual(["09175550148"])
    expect(forCells("0917 555 0148", "phone", [4], set)).toBeNull()
    expect(forCells("123-456-789-000", "tin", [3, 3, 3, 5], set)).toEqual(["123", "456", "789", "000"])
    expect(forCells("123456789", "ssn", [3, 2, 4], set)).toEqual(["123", "45", "6789"])
    expect(forCells("March 5, 1990", "birthDate", [8], set)).toEqual(["03051990"])
  })
  test("an address in parts, only when there's no doubt which part is which", () => {
    const parts = (a: string) => Object.values(splitAddress(a)).join("|")
    expect(parts("500 Oak Ave, Springfield, IL 62704")).toBe("500 Oak Ave|Springfield|IL|62704|")
    expect(parts("500 Oak Ave, Apt 4B, Springfield, IL 62704-1234")).toBe("500 Oak Ave, Apt 4B|Springfield|IL|62704-1234|")
    expect(parts("18 Mabini Street, Quezon City 1100")).toBe("18 Mabini Street|Quezon City||1100|")
    expect(parts("Unit 5, 18 Mabini St, Brgy. Pinyahan, Quezon City, Metro Manila 1100, Philippines")).toBe("Unit 5, 18 Mabini St, Brgy. Pinyahan|Quezon City|Metro Manila|1100|Philippines")
    expect(parts("10 Downing Street, London SW1A 2AA")).toBe("10 Downing Street|London||SW1A 2AA|")
    expect(parts("Rose Cottage, Mill Lane, Little Barton, Suffolk")).toBe("||||")
    expect(parts("PO Box 1200")).toBe("||||")
  })
  test("typed dates", () => {
    const iso = (t: string, o: "mdy" | "dmy" = "mdy") => readDate(t, o)?.toDateString() ?? null
    expect(iso("1990-03-05")).toBe("Mon Mar 05 1990")
    expect(iso("5 March 1990")).toBe("Mon Mar 05 1990")
    expect(iso("05/03/1990", "dmy")).toBe("Mon Mar 05 1990")
    expect(iso("25/12/1990")).toBe("Tue Dec 25 1990")
    expect(iso("13/13/1990")).toBeNull()
    expect(iso("3/5/90")).toBeNull()
  })
})
