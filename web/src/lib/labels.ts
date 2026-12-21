// What a printed label asks for, and whose detail it wants: "Tenant’s Signature" asks for the tenant's
// signature, "Name/Title" for two things, "Date of birth" for something Smart Fill has to be told.
// Only words are looked at here; where things are on the page is lib/autofill's and lib/parties' job.
import { formatDate } from "./constants"
import type { SigSet } from "./types"

/** Typographic characters as plain ones, one for one, so positions in the text stay the same. */
export const plain = (s: string) =>
  s
    .replace(/[‘’ʼ´`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, " ")
    .replace(/[‐-‒]/g, "-")

// ---------- Who ----------

/**
 * Someone a form names. `prior` says how likely the person using Smart Sign is to be them: 0 for people
 * who are never the signer (a witness, the office), 2 for roles forms are written for (employee, tenant),
 * 1 for either side of a deal (client, contractor), which only the person knows.
 */
export type Role = { id: string; prior: 0 | 1 | 2 }

const ROLES: [id: string, prior: Role["prior"], words: string][] = [
  ["witness", 0, "witness(?:es)?"],
  ["notary", 0, "notary(?:\\s+public)?|commissioner\\s+of\\s+oaths"],
  ["office", 0, "office\\s+(?:staff|personnel|use)|\\w+ing\\s+(?:officer|official|clerk)|cashier|registrar"],
  ["approver", 0, "supervisor|manager|(?:school\\s+)?administrator|(?:department|dept\\.?)\\s+(?:head|chair)|advis[eo]r|(?:(?:associate|assistant)\\s+)?dean|(?:school\\s+)?counsell?or|instructor|professor|head\\s+of\\s+(?:office|department|agency)|immediate\\s+superior|approver|reviewer|verifier|interviewer|human\\s+resources?|hr"],
  ["family", 0, "family\\s+members?|non-?custodial\\s+parent|spouse|(?:your|civil|domestic)\\s+partner|husband|wife|decedent|deceased|father|mother|son|daughter|child(?:/?ren)?|dependents?|next\\s+of\\s+kin|relatives?|emergency\\s+contact|contact\\s+person|(?:person|who)\\s+to\\s+(?:contact|notify|call)(?:\\s+in\\s+(?:case\\s+of\\s+)?(?:an?\\s+)?emergency)?|in\\s+case\\s+of\\s+(?:an?\\s+)?emergency|(?:(?:trade|credit|character|personal|professional|business|bank|work)\\s+)*references?|referees?"],
  ["preparer", 0, "(?:paid\\s+)?preparer|translator|interpreter|designee"],
  ["physician", 0, "physician|doctor|(?:health\\s*care\\s+)?provider|nurse|dentist"],
  ["employee", 2, "employees?|staff\\s+member|workers?|new\\s+hire"],
  ["tenant", 2, "(?:co-?)?tenants?|lessees?|renters?|residents?|occupants?"],
  ["borrower", 2, "(?:co-?)?borrowers?|mortgagors?|debtors?"],
  ["applicant", 2, "(?:co-?)?applicants?|appointees?|candidates?|registrants?|enrollees?|claimants?|petitioners?|declarants?|affiants?|victims?|complainants?"],
  ["student", 2, "students?|pupils?|trainees?|interns?"],
  ["patient", 2, "patients?"],
  ["participant", 2, "participants?|volunteers?|attendees?|visitors?|guests?|passengers?|model|subject"],
  ["member", 2, "members?|subscribers?|card\\s*holders?|account\\s*holders?|insured|veterans?"],
  ["taxpayer", 2, "tax\\s*payers?|beneficial\\s+owner|filer"],
  ["signer", 2, "signers?|signees?|signatory|undersigned|users?|individual|person\\s+(?:signing|completing|filing|making|claiming|submitting|requesting)|u\\.?s\\.?\\s+person|entity\\s*/\\s*individual"],
  ["requester", 1, "request[eo]rs?"],
  ["policyholder", 1, "policy\\s*holders?"],
  ["beneficiary", 1, "beneficiar(?:y|ies)(?:/ies)?"],
  ["guardian", 1, "parents?|(?:legal\\s+)?guardians?"],
  ["employer", 1, "employers?|withholding\\s+agents?"],
  ["landlord", 1, "landlords?|lessors?|property\\s+owner"],
  ["guarantor", 1, "guarantors?|co-?\\s?signers?|suret(?:y|ies)"],
  ["lender", 1, "lenders?|creditors?|mortgagees?"],
  ["seller", 1, "sellers?|vendors?|transferors?|assignors?|grantors?"],
  ["buyer", 1, "buyers?|purchasers?|transferees?|assignees?|grantees?"],
  ["client", 1, "clients?|customers?|hiring\\s+(?:party|entity)"],
  ["owner", 1, "(?:co-?\\s?)?(?:(?:vehicle|registered|business)\\s+)?owners?"],
  ["contractor", 1, "(?:independent\\s+|sub-?)?contractors?|consultants?|freelance(?:rs?|\\s+workers?)|service\\s+provider|suppliers?"],
  ["recipient", 1, "recipient|receiving\\s+party"],
  ["discloser", 1, "disclosing\\s+party|discloser"],
  ["licensor", 1, "licensors?"],
  ["licensee", 1, "licensees?"],
  ["investor", 1, "investors?"],
  ["company", 1, "business\\s*/\\s*organi[sz]ation|company|corporation|organi[sz]ation|firm|agency|university|college|school|institution|bank"],
  ["first party", 1, "first\\s+party|party\\s+(?:a|1|one)"],
  ["second party", 1, "second\\s+party|party\\s+(?:b|2|two)|other\\s+party"],
  ["representative", 1, "authori[sz]ed\\s+signator(?:y|ies)|(?:authori[sz]ed\\s+)?(?:representatives?|agents?|officers?|officials?)|authori[sz]ed\\s+(?:individual|employee)|attorney(?:-in-fact)?|principal(?!\\s+[a-z])|trustee|partner|law\\s+(?:students?|graduates?)"],
]
const ROLE_RES = ROLES.map(([id, prior, words]) => ({ role: { id, prior } as Role, re: new RegExp(`\\b(?:${words})\\b`, "i") }))
const ANY_ROLE = ROLES.map((r) => r[2]).join("|")
const ROLE_LEAD = "(?:additional|authori[sz]ed|present|previous|(?:primary\\s*/\\s*)?current|working|new|the|primary|principal|other|legal|minor)"
/**
 * One or more roles in a row, as in "Parent/Guardian" or "Employer or Authorized Representative". "Legal guardian" is
 * two words or one role, so with no limit a long list of them would be tried every way.
 */
const ROLE_RUN = `(?:${ROLE_LEAD}\\s+){0,3}(?:${ANY_ROLE})(?:\\s*(?:/|,|&|\\bor\\b|\\band\\b)\\s*(?:${ROLE_LEAD}\\s+){0,2}(?:${ANY_ROLE})){0,5}`

/** Words that only name somebody: "Participant if over 18", "Tenant(s)". */
export const ROLE_ONLY = new RegExp(`^(?:the\\s+)?${ROLE_RUN}(?:\\(s\\))?(?:\\s*#?\\s?\\d)?(?:\\s+if\\b.{2,40})?$`, "i")

/** "Employees' representative" and "Veterans service organization representative" sign for them, and aren't them. */
const ON_BEHALF = new RegExp(`\\b(?:${ROLES.filter((r) => r[1] === 2).map((r) => r[2]).join("|")})(?:'s|s'|')?\\s+(?:(?:service|organi[sz]ation|legal|authori[sz]ed|accredited|designated|appointed)\\s+){0,3}(?:representative|agent|attorney)\\b`, "i")

/** The first person or side these words name, and where. */
function roleAt(text: string): { role: Role; at: number } | null {
  const t = plain(text)
  if (ON_BEHALF.test(t)) return { role: { id: "representative", prior: 1 }, at: 0 }
  let best: { role: Role; at: number } | null = null
  for (const { role, re } of ROLE_RES) {
    const m = re.exec(t)
    if (m && (!best || m.index < best.at)) best = { role, at: m.index }
  }
  return best
}
export const roleOf = (text: string): Role | null => roleAt(text)?.role || null

/** Somebody a signature names in words this doesn't know: "Management", "Cornell University". */
export const namedRole = (name: string): Role => ({ id: "name:" + plain(name).trim().toLowerCase(), prior: 1 })

const LEADS = new RegExp(`^(?:(?:an?|your|each|all|duly|${ROLE_LEAD})\\s+)+`, "i")
/** Whose, when the words are about that person: "the custodial parent", but not "other insurance the enrollee has". */
function ownerRole(owner: string): Role | null {
  const r = roleAt(owner)
  const before = r ? plain(owner).slice(0, r.at).trim().replace(/$/, " ").replace(LEADS, "").replace(/\s+(?:or|and|&|\/)\s*$/i, "").trim() : ""
  return r && (!before || (!/\s/.test(before) && !/^(?:when|which|what|who|whom|where|how)$/i.test(before))) ? r.role : null
}
/** The person a phrase ends on: the father in "Applicant's father". */
const personIn = (text: string) => {
  const last = roleOf(/(?:'s|s')\s+(.+)$/.exec(plain(text))?.[1] || "")
  return last?.prior === 0 ? last : roleOf(text)
}

// Lines that put someone else in charge of what's under them, such as "Noted by:" and "For office use only".
const OTHER_BY =
  /^(?:for\s+(?:the\s+)?)?(?:(?:witnessed|noted|approved|reviewed|verified|received(?:\s*(?:&|and)\s*processed)?|recommended|certified|attested|checked|endorsed|processed|authori[sz]ed|issued|evaluated|interviewed|validated|posted|encoded|released|sworn|subscribed)\s+(?:and\s+\w+\s+)?by|recommending\s+approval|approved(?:\s*\/\s*disapproved)?)\b/i
const OFFICE_ONLY = /\b(?:for\s+)?(?:[\w.&-]+\s+){0,4}use\s+only\b|^employers?\s+only$/i
const FILLED_BY = /\b(?:filled|completed|accomplished)(?:[\s-]*(?:out|up|in))?\s+by\s+(?:the\s+)?(.+)$/i
const SELF_BY = /^(?:conforme|acknowledged(?:\s+and\s+agreed)?(?:\s+by)?|agreed(?:\s+(?:and|&)\s+accepted)?\s+by|accepted(?:\s+(?:and|&)\s+agreed)?\s+by|with\s+my\s+consent)$/i

/**
 * A heading over places to fill, and whose they are: "COMPANY:", "Landlord", "Noted by:", "For HR use only".
 * Null for any other words. `wide` headings cover the full page width below them.
 */
export function headingOf(text: string): { role: Role; wide: boolean } | null {
  // "Claimant's information (if other than the veteran)" is for people whose is.
  if (/\(\s*if\s+(?:other\s+than|different)\b/i.test(text) && /\b(?:information|details|part|section)\b/i.test(text)) return { role: { id: "other", prior: 0 }, wide: true }
  // "2 Representative(s) must sign and date this form": a numbered part about someone, down to the next one.
  const numbered = new RegExp(`^\\d{1,2}\\.?\\s+(${ROLE_RUN})(?:\\(s\\))?(?:\\s+(?:information|signature|declaration)\\b|\\s+must\\b|\\.\\s)`, "i").exec(plain(text).trim())
  if (numbered) return { role: roleOf(numbered[1])!, wide: true }
  const t = plain(text)
    .replace(/^\W+|[\s:;,.*]+$/g, "")
    .replace(/:\s*(?=\()/, " ") // "Provider: (who is releasing the information)"
    .replace(/^\d{1,2}(?:\.\d{1,2}\s+|[\]).]\s*)/, "")
    .replace(/^(?:name\s+and\s+address|details|information|particulars)\s+(?:of|about|on)\s+/i, "")
    .replace(/[a-z]\s+\d{1,2}$/i, (m) => m[0]) // a footnote's number
    .replace(/^(?:part|section|item|step|box)\s+[\divxa-c]{1,4}\b[\s.:–—-]*/i, "")
    .replace(/^[a-z]\.\s+/i, "")
    .replace(/\((?:s|es|ies|ren)\)|\/(?:s|es|ies|ren)\b/gi, "") // "Dependent(s)", "Beneficiary/ies"
    .trim()
  // "Worker." on a line of its own is the end of a sentence.
  if (!t || t.length > 90 || /[a-z]\.\s*$/.test(text)) return null
  if (OFFICE_ONLY.test(t)) return { role: { id: "office", prior: 0 }, wide: false }
  // "To be filled out by the registrant", "Completed by employer": the page below is theirs.
  // In brackets it's a note to the box it's in.
  const by = /^\s*\(/.test(text) ? null : FILLED_BY.exec(t)
  if (by) {
    const role = roleOf(by[1])
    return { role: role?.prior === 2 ? role : { id: "office", prior: 0 }, wide: true }
  }
  // "References (Persons not related to the applicant)" is a heading with a note.
  const short = t.replace(/\s*\([^)\d]*\)?$/, "")
  if (short.length < t.length && short.length > 3 && t.length > 60) return headingOf(short)
  // "Employer (Sum of items 38 and 52)" is the end of a sentence.
  if (t.length > 60 || /\([^)]*\d/.test(t) || /^[a-z]|,\s*$/.test(plain(text).trim())) return null
  // "Release records to:" is whoever gets them.
  if (/^(?:release|disclose)\s+(?:\w+\s+){0,3}to$/i.test(t)) return { role: { id: "other", prior: 0 }, wide: false }
  // Columns for people one after the other: "First child", "Second person".
  if (/^(?:first|second|third|fourth|fifth|sixth|\d(?:st|nd|rd|th))\s+(?:child|person|adult|dependa?e?nt)$|^(?:child|person|dependa?e?nt)\s+\d$/i.test(t)) return { role: { id: "family", prior: 0 }, wide: false }
  if (OTHER_BY.test(t) && t.split(/\s+/).length <= 6) return { role: { id: "approver", prior: 0 }, wide: false }
  if (SELF_BY.test(t)) return { role: { id: "signer", prior: 2 }, wide: false }
  if (new RegExp(`^(?:(?:for|on\\s+behalf\\s+of)\\s+)?(?:the\\s+)?(?:${ROLE_RUN}'s\\s+)?${ROLE_RUN}(?:'s)?(?:\\s+(?:maiden|full|complete))*(?:\\s+(?:information|details|name|signature|(?:(?:acceptance|acknowledge?ment|agreement|certification|declaration|statement)(?:\\s+(?:and|&)\\s+)?)+))?(?:\\s*\\([^)]*\\))?$`, "i").test(t)) return { role: roleOf(t)!, wide: false }
  return null
}

// ---------- What ----------

/** Things forms ask people for. Smart Fill fills the ones the set has; the rest it can ask for by name. */
const NUM = "(?:numbers?|no\\(?s?\\)?\\.?|nos\\.?|num\\.?|nbr\\.?|#(?:'s)?|id)"
const CONCEPTS: Record<string, string> = {
  signature: "signature(?:\\(s\\))?|signed|sign(?:\\s+here)?|by|x|e-?signature|specimen\\s+signature",
  initials: "initials?(?:\\s+here)?",
  date:
    "date(?:\\s+(?:signed|today|accomplished|completed|filed|prepared|executed|of\\s+(?:signing|signature|filing|execution|application)))?(?:\\s*(?:&|and|/)\\s*time)?|dated|(?:signature|signing|signed)\\s+date|date\\s+of\\s+signature",
  name: "name(?:\\(s\\)|s)?|(?:requested|prepared|submitted|filed|accomplished|completed)\\s+by|print|printed|first\\s+and\\s+last\\s+name|legal\\s+name\\s+of\\s+entity|name\\s+in\\s+full|i",
  firstName: "first(?:\\s+name)?|given\\s+names?|forename",
  middleName: "middle(?:\\s+name)?",
  middleInitial: "middle\\s+initials?|m\\.?\\s?i\\.?",
  lastName: "last(?:\\s+name)?|surname|family\\s+name",
  email: "e-?mail(?:\\s+(?:address(?:es)?|add\\.?))?|email\\s+id",
  phone:
    `(?:(?:mobile|cell(?:ular|phone)?|contact|tel(?:ephone)?\\.?|phone|telephone)(?:\\s*/\\s*(?:mobile|cell(?:ular|phone)?|telephone|phone))?(?:\\s+phone)?(?:[\\s.]*${NUM}(?:/s)?)?)(?:\\s*/\\s*s)?`,
  fax: `fax(?:[\\s.]*${NUM})?`,
  address: "(?:street\\s+address|address|number\\s+and\\s+street)(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or)\\s+)?(?:apt\\.?|apartment|suite|unit|room|rural\\s+route|p\\.?\\s?o\\.?\\s+box)(?:\\s+(?:number|no\\.?|#))?)+|address(?:es)?|address\\s+(?:in\\s+full|line\\s+1)|(?:street|mailing|postal|residence)\\s+address",
  street: "(?:street|house)\\s+(?:number|no\\.?)\\s*(?:and|&)\\s*(?:street\\s+)?name|(?:number|no\\.?)\\s*(?:and|&)\\s*street(?:\\s+name)?|street\\s+(?:and|&)\\s+(?:house\\s+)?number",
  city: "(?:city|town|municipality)(?:(?:\\s*(?:/|,|\\bor\\b)\\s*|\\s+)+(?:city|town|municipality|village|post\\s+office))*",
  state: "states?(?:\\s*/\\s*province)?|province",
  zip: "(?:zip|postal|post)(?:\\s*/\\s*(?:zip|postal))?(?:\\s*code)?(?:\\s*\\+\\s*4)?|postcode",
  country: "country",
  company: "company|organi[sz]ation|firm|(?:company|business|organi[sz]ation|firm|corporate)\\s+name|name\\s+of\\s+(?:the\\s+)?(?:company|business|organi[sz]ation|firm|establishment)",
  jobTitle: "(?:job\\s+|position\\s+|official\\s+)?title|position|designation|occupation|job\\s+role|role",
  department: "department|dept\\.?",
  employeeNumber: `(?:employee|emp\\.?|staff|personnel)\\s*(?:id\\s*)?${NUM}|employee\\s+id`,
  birthDate: "(?:date\\s+of\\s+birth|birth\\s*-?date|birthday|d\\.?o\\.?b\\.?|birth\\s*day)",
  birthPlace: "(?:place\\s+of\\s+birth|birth\\s*place)",
  nationality: "nationality|citizenship|country\\s+of\\s+citizenship",
  sex: "sex|gender",
  civilStatus: "(?:civil|marital)\\s+status",
  ssn: `(?:u\\.?s\\.?\\s+)?(?:ssn|s\\.s\\.n\\.|social\\s+security(?:\\s+${NUM})?)(?:\\s+or\\s+itin)?`,
  tin: `tin|(?:tax(?:payer)?\\s+)?identification\\s+${NUM}|tax\\s+id(?:entification)?(?:\\s+${NUM})?|taxpayer\\s+identification\\s+${NUM}`,
  ein: `(?:employer\\s+(?:identification|id)\\s+${NUM}|e\\.?i\\.?n\\.?)`,
  passport: `passport(?:\\s+${NUM})?`,
  website: "web\\s*site|url",
}
const SIGN_OVER_NAME =
  /\b(?:signature|sign(?:ed)?)\s+(?:over|above|and|&|with)\s+(?:the\s+)?(?:(?:complete|full|print(?:ed)?|legal)\s+)*name\b|\bsignature\s*\/\s*(?:print(?:ed)?\s+)?name\b|\b(?:print(?:ed)?\s+|full\s+)*name\s*(?:over|and|&|with|\/)\s*signature\b/i

/** Words that can sit in front of what's asked without changing it: "Full legal name", "Home address". */
const PLAIN_LEAD = "(?:full|complete|legal|print(?:ed)?|typed?|your|my|today'?s|current|present|personal|primary|valid|actual|authori[sz]ed|handwritten|authori[sz]ing|digital|electronic|official|enter|provide|indicate|please)"
/** Kinds of address and phone. "Street name" is not a name. */
const PLACE_LEAD = "(?:new|permanent|registered|residential|residence|home|mailing|street|postal|local|daytime|evening|work|business)"
const CONCEPT_RES = Object.entries(CONCEPTS).map(([kind, words]) => ({
  kind,
  re: new RegExp(`^(?:(?:${PLAIN_LEAD}${/^(?:address|phone|email|fax)$/.test(kind) ? "|" + PLACE_LEAD : ""})\\s+)*(?:${words})$`, "i"),
}))

/** Words around a label that say how to write it, not what to write. */
const HOW = /\b(?:please\s+)?(?:print|type)(?:\s+(?:clearly|or\s+type|legibly|in\s+ink|name))?$|\bplease\s+print\b|\b(?:in\s+)?block\s+letters\b|\bif\s+(?:any|applicable|available)\b.*$|\b(?:required|optional)$/gi

export type DateOrder = "mdy" | "dmy" | "ymd"
export type Ask = {
  /** What to write, in order. "signatureOverName" is a signature with the typed name under it. */
  kinds: string[]
  /** Whose: the role the label names, or null when it only says "Name" or "Signature". */
  role: Role | null
  /** The words naming whose it is, such as "Landlord", as printed. */
  owner: string
  /** How the form wants the date written, from a note such as "(mm/dd/yyyy)". */
  date: { order: DateOrder; sep: string; year: 2 | 4 } | null
  /** The form asks for the last name first. */
  lastFirst: boolean
}

/** The date format a note asks for, such as "(MM-DD-YYYY)". */
export function dateHint(text: string): Ask["date"] {
  const words = /\b(day|month|year)\W+(day|month|year)\W+(day|month|year)\b/i.exec(text)
  if (words) text = [words[1], words[2], words[3]].map((w) => (/^y/i.test(w) ? "yyyy" : w[0].repeat(2))).join("/")
  const m = /\b(m{1,2}|d{1,2}|y{2,4})\s*([/\-. ]?)\s*(m{1,3}|d{1,2})\s*([/\-. ]?)\s*(d{1,2}|m{1,2}|y{2,4})\b/i.exec(text)
  if (!m) return null
  const order = [m[1], m[3], m[5]].map((x) => x[0].toLowerCase()).join("") as DateOrder
  if (order !== "mdy" && order !== "dmy" && order !== "ymd") return null
  const y = [m[1], m[3], m[5]].find((x) => /^y/i.test(x))!
  return { order, sep: m[2].trim() || "/", year: y.length <= 2 ? 2 : 4 }
}

/** A label without its numbering, brackets, stars and colon. Notes in brackets come back apart. */
export function bare(label: string): { text: string; notes: string } {
  let t = plain(label).replace(/\s+/g, " ").trim()
  // "(Signature)" and "[Name]" are the label, not a note.
  const whole = /^[([]([^()[\]]*)[)\]]\s*:?$/.exec(t)
  if (whole) t = whole[1]
  const notes: string[] = []
  t = t.replace(/\(([^)]*)\)?/g, (all, note: string) => {
    if (/^s$/i.test(note)) return all
    notes.push(note)
    return " "
  })
  t = t
    .replace(/^[\s*•▪◦☐□▶►–—-]+/, "")
    .replace(/^(?:\d{1,2}(?:\s?[a-z]|\.\d)?[.)]?\s+|\d{1,2}[.)]|[a-h][.)]\s*)(?=[A-Za-z])/i, "")
    .replace(/[\s:;.,*_▶►–—-]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
  return { text: t, notes: notes.join(" ") }
}

type Target = { kind: string; re: RegExp }

// Words that forms shorten or swap, for details the person named themselves: "Badge number" also matches "Badge No.".
const NUMBER = "number|no\\.?|nos?\\.|num\\.?|nbr\\.?|#"
const WORD_ALTS: Record<string, string> = {
  number: NUMBER,
  no: NUMBER,
  "#": NUMBER,
  num: NUMBER,
  identification: "identification|id",
  identifier: "identifier|id",
  id: "id|identification|identifier",
  telephone: "telephone|phone|tel\\.?",
  phone: "phone|telephone|tel\\.?|mobile|cell",
  address: "address|addr\\.?",
  employee: "employee|emp\\.?|staff",
  staff: "staff|employee|emp\\.?",
  department: "department|dept\\.?",
  organization: "organi[sz]ation|org\\.?",
  organisation: "organi[sz]ation|org\\.?",
  reference: "reference|ref\\.?",
  account: "account|acct\\.?|a/c",
  registration: "registration|reg\\.?",
  license: "licen[cs]e|lic\\.?",
  licence: "licen[cs]e|lic\\.?",
  certificate: "certificate|cert\\.?",
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** What a phrase is known as here, such as "phone" for "Mobile no.", or null. */
export function conceptOf(phrase: string): string | null {
  const t = bare(phrase).text.replace(HOW, "").trim()
  return CONCEPT_RES.find((c) => c.re.test(t))?.kind || null
}

const targetCache = new WeakMap<SigSet, Target[]>()
/**
 * The person's own details that the usual kinds don't cover, each with the ways a form may write its name.
 * With two of a kind, such as "Home phone" and "Work phone", both go by the name the person gave them.
 */
function ownTargets(set: SigSet): Target[] {
  let list = targetCache.get(set)
  if (!list) {
    const has = set.details.filter((d) => d.key.trim() && d.value.trim())
    const kinds = has.map((d) => conceptOf(d.key))
    list = has
      .filter((_, i) => !kinds[i] || kinds.filter((k) => k === kinds[i]).length > 1)
      .map((d) => {
        const words = plain(d.key).trim().toLowerCase().split(/[\s.:]+|(?=#)/).filter(Boolean)
        return { kind: d.key.trim(), re: new RegExp(`^${words.map((w) => `(?:${WORD_ALTS[w] || escapeRe(w)})`).join("[\\s.]*")}$`, "i") }
      })
      .sort((a, b) => b.kind.length - a.kind.length)
    targetCache.set(set, list)
  }
  return list
}

/** One thing a label asks for: a detail the person named themselves first, then the usual ones. */
function kindOf(phrase: string, own: Target[]): string | null {
  const t = phrase.trim().replace(/[\s:;.,]+$/, "")
  if (!t) return null
  return own.find((x) => x.re.test(t))?.kind || CONCEPT_RES.find((c) => c.re.test(t))?.kind || null
}

/** "Surname, First name, Middle name" printed with or without anything between. */
const LAST_FIRST = /^(?:last\s+name|surname|family\s+name)\W+(?:first|given)(?:\s+name)?(?:\W+(?:middle|m\.?i\.?)(?:\s+(?:name|initial))?)?$/i
const FIRST_LAST = /^(?:first|given)(?:\s+name)?\W+(?:(?:middle|m\.?i\.?)(?:\s+(?:name|initial))?\W+)?(?:last|family|sur)\s*name$/i

const POSSESSIVE = /^(.{2,60}?)(?:'s|s'|')\s+(.+)$/i
const OF = /^(.+?)\s+(?:of|for|by)\s+(?:the\s+|an?\s+)?(.{2,80})$/i
/** "Signature of the applicant" as its two halves. "Name of business for freelance worker" is the worker's business. */
function ofOwner(t: string, own: Target[]): string[] | null {
  for (const m of t.matchAll(/\s+(?:for|of|by)\s+(?:the\s+|an?\s+)?/gi)) {
    const [what, whose] = [t.slice(0, m.index), t.slice(m.index + m[0].length)]
    if (/\s/.test(what) && kindOf(what, own) && ownerRole(whose)) return [t, what, whose]
  }
  return OF.exec(t)
}
const LEAD_ROLE = new RegExp(`^(${ROLE_RUN}(?:\\s+(?:${ANY_ROLE}))?)\\s+(.+)$`, "i")
/** "Name and title", "Signature/Date", "City, state, and ZIP code". */
const PARTS = /\s*(?:\/|,|&|\+|;|\band\b|\bor\b)\s*/i

const IF_OTHER = /\bif\s+(?:different|other\s+than|not\s+the\s+same)\b/i
/** Whether a field is only for people it applies to, such as "New name, if applicable". */
export const forSome = (tip: string) => IF_OTHER.test(tip) || OTHER_NAME.test(tip)
/** A name the signer had or could have, not the one they sign with. */
export const OTHER_NAME = /\b(?:new|other|additional|previous|former|maiden|birth)\s+(?:(?:legal|last)\s+)?names?\b|\bnames?\s+(?:used|at\s+birth)\b|\bname\s+under\s+which\b/i
/**
 * What a label asks for, or null when it isn't one of the things Smart Fill knows: a sentence, a heading,
 * or a detail of something else ("Name of school", "Document title").
 */
export function askOf(label: string, set: SigSet): Ask | null {
  const own = ownTargets(set)
  const { text, notes } = bare(label)
  // "and address" is the end of a sentence that started on the line above.
  if (!text || text.length > 90 || /^(?:and|or)\s/.test(text)) return null
  let t = text.replace(HOW, "").replace(/[\s:;.,*–—-]+$/, "").trim() || text
  const said = plain(label)
  const ask: Ask = { kinds: [], role: null, owner: "", date: dateHint(said), lastFirst: /\blast\b.*\bfirst\b/i.test(notes) }
  // A note can name whose it is, or that the title is Mr or Ms.
  const noteRole = notes && notes.length < 60 ? roleOf(notes) : null
  if (noteRole && new RegExp(`^(?:${ROLE_RUN})$`, "i").test(notes.trim())) {
    ask.role = noteRole
    ask.owner = notes.trim()
  }
  // A title that is Mr or Ms, or that only somebody signing for a company has.
  if (/title|position/i.test(t) && /\bmrs?\b|\bms\b|\bif\b/i.test(said)) return null
  // "Parent or guardian's signature (if under 18)" is only for some.
  if (/\bif\s+(?:the\s+\w+\s+is\s+)?(?:under|below|an?\s+minor|a\s+minor|minor)\b/i.test(said) && roleOf(t)?.id === "guardian") {
    const a = askOf(plain(label).replace(/\W*\bif\s.*$/i, ""), set)
    return a && { ...a, role: { id: "guardian", prior: 0 } }
  }
  // "Mailing address (if different from above)" is for people whose is.
  if (IF_OTHER.test(said)) return null
  // "Name of signatory (if the client is a company)".
  if (/\bif\s+(?:the|an?|your?|line)\b/i.test(notes) && /\bname\b/i.test(t) && !/signature/i.test(t)) return null
  if (/^name\s+of\s+(?:the\s+)?entity$/i.test(t) && /\bif\b/i.test(notes)) return null
  if (LAST_FIRST.test(t)) return { ...ask, kinds: ["name"], lastFirst: true }
  if (FIRST_LAST.test(t)) return { ...ask, kinds: ["name"] }

  const over = SIGN_OVER_NAME.exec(t)
  if (over) {
    const rest = (t.slice(0, over.index) + " " + t.slice(over.index + over[0].length)).replace(/^\W+|\W+$/g, "").trim()
    if (rest) {
      const role = roleOf(rest)
      // "Signature over printed name and date signed" still asks for the same thing first.
      if (!role && rest.length > 24) return null
      if (role) Object.assign(ask, { role, owner: rest.replace(/^(?:of|for)\s+(?:the\s+)?|(?:'s|')$/gi, "").trim() })
    }
    ask.kinds = ["signatureOverName"]
    return ask
  }

  // Taking something back is its own decision: "Signature of custodial parent revoking the release".
  if (/\bsign/i.test(t) && /\b(?:revok\w+|revocation|cancell?(?:ing|ation)|withdraw\w*)\b/i.test(t)) return { ...ask, kinds: ["signature"], role: { id: "other", prior: 0 } }

  // "Signature/Stamp" is for an office.
  if (/^(?:official\s+)?(?:signature\s*(?:\/|and|&)\s*(?:official\s+)?stamp|stamp\s*(?:\/|and|&)\s*signature)$/i.test(t)) return { ...ask, kinds: ["signature"], role: { id: "office", prior: 0 } }

  // "(Please print)" says how, not what.
  if (/^please\s+(?:print|type)$/i.test(t)) return null
  let whole = kindOf(t, own)
  // "Taxpayer identification number (SSN or ITIN)".
  if (whole === "tin" && /\bssn\b/i.test(notes) && detail(set, "ssn")) whole = "ssn"
  // "Name: (Last)".
  const part = whole === "name" ? conceptOf(notes) : null
  if (part && /^(?:first|middle|last)Name$/.test(part)) whole = part
  if (whole) return { ...ask, kinds: [whole], role: ask.role || (whole === "signature" && /^your\b/i.test(t) ? { id: "signer", prior: 2 } : null) }

  // Whose: "Signature of the applicant", "Tenant's name", "Landlord signature".
  const of = ofOwner(t, own)
  const lead = POSSESSIVE.exec(t) || LEAD_ROLE.exec(t)
  if (lead && !/^today$/i.test(lead[1])) {
    ask.owner = lead[1].trim()
    // "Partner's signature" beside the claimant's is a husband's or wife's, not a firm's partner's.
    ask.role = /^partner$/i.test(ask.owner) && POSSESSIVE.test(t) ? { id: "family", prior: 0 } : roleOf(lead[1])
    // "Employer's or payer's name".
    t = lead[2].replace(/^(?:or|and|&)\s+\S+(?:'s|s')\s+/i, "")
    // "Tenant #1 signature" is this tenant's, and "Tenant #2 name" the next one's.
    const no = /^(?:#|no\.?)\s*(\d{1,2})\s+/i.exec(t)
    if (no) t = t.slice(no[0].length)
    if (no && no[1] !== "1") ask.role = { id: "other", prior: 0 }
  } else if (of && !/^(?:department|dept|state|city|town|province|country)\b/i.test(of[1])) {
    ask.owner = of[2].trim()
    ask.role = ownerRole(of[2])
    t = of[1]
  }
  // Someone or something this doesn't know: "Name of school", "Dog's name". A signature is still somebody else's,
  // unless the form already has the signer's name in it.
  if (ask.owner && !ask.role) {
    if (kindOf(t, own) !== "signature") return null
    const me = plain(detail(set, "name")).toLowerCase()
    return { ...ask, kinds: ["signature"], role: me && plain(ask.owner).toLowerCase().includes(me) ? { id: "signer", prior: 2 } : { id: "other", prior: 0 } }
  }
  // "Guarantor signature": somebody's, even when this doesn't know who that is.
  const theirs = !ask.owner && /^[A-Z]/.test(t) && /^(.{2,50}?)(?:'s)?\s+signature$/i.exec(t)
  if (theirs && !/\b(?:not|for|this|no|section|part|step|certification|statement|declaration)\b|[,–—-]\s*$/i.test(theirs[1])) return { ...ask, kinds: ["signature"], owner: theirs[1], role: roleOf(theirs[1]) || namedRole(theirs[1]) }
  const parts = t.split(PARTS).filter((p) => p.trim())
  if (!parts.length || parts.length > 6) return null
  const kinds: string[] = []
  for (const p of parts) {
    const k = kindOf(p, own)
    if (!k) return null
    if (!kinds.includes(k)) kinds.push(k)
  }
  // "SSN or TIN" is one number.
  if (kinds.includes("ssn") && (/\bor\b/i.test(t) || kinds.every((k) => /^(?:ssn|tin|ein)$/.test(k)))) kinds.splice(0, kinds.length, detail(set, "ssn") ? "ssn" : kinds.find((k) => k !== "ssn") || "ssn")
  // "First name and initial" means the middle one.
  if (kinds.includes("firstName")) kinds.splice(0, kinds.length, ...kinds.map((k) => (k === "initials" ? "middleInitial" : k)))
  // "Address, city, state and ZIP" is one address, whole.
  if (kinds.includes("address")) return { ...ask, kinds: kinds.filter((k) => !/^(?:city|state|zip|country)$/.test(k)) }
  // "Last name, first name, middle initial" is one name, last name first.
  if (kinds.includes("lastName") && kinds.includes("firstName") && kinds.every((k) => /Name$|^middleInitial$/.test(k))) {
    ask.lastFirst = kinds.indexOf("lastName") < kinds.indexOf("firstName")
    return { ...ask, kinds: ["name"] }
  }
  // "Print name and position/Signature" is one line with both on it.
  if (kinds.includes("name") && kinds.includes("signature")) return { ...ask, kinds: ["signatureOverName", ...kinds.filter((k) => k !== "name" && k !== "signature")] }
  // "Name of school" is not a person's name.
  if (ask.role?.id === "company" && kinds.some((k) => /name$/i.test(k))) return null
  return { ...ask, kinds }
}

/**
 * What a form field's own tooltip asks for. Tooltips are written for screen readers: "Section 1. Enter
 * Employee's E-mail Address." The parts are read one by one, and the part before says whose it is.
 */
export function askOfTip(tip: string, set: SigSet): Ask | null {
  // "Fax No:_Accounts contact:" took in the label over its own.
  tip = tip.replace(/^.*:_(?!row)(?=[a-z])/i, "")
  const direct = askOf(tip, set)
  if (direct || forSome(tip)) return direct
  let role: Role | null = null
  let owner = ""
  let found: Ask | null = null
  let otherDate = false
  let stranger = false
  // The last part that asks for something is the field's own: "Your Signature. Date of Signature."
  const said = plain(tip)
    .replace(/\b([a-z])\.\s?([a-z])\./gi, "$1$2")
    .replace(/\((?!\s*if\b)[^)]{26,}\)/gi, " ")
  for (const raw of said.split(/[.;:\n]+\s*,?\s*|\s[-–—]\s/)) {
    if (/\bsign(?:ed)?\s+(?:electronically|in\s+ink|by\s+hand)\b/i.test(raw)) continue
    const part = raw
      .replace(/^\s*(?:please\s+)?(?:enter|type|provide|print|indicate|select|write|input)\s+(?:(?:your|the|in|a|an)\s+)*/i, "")
      .replace(/\b\d[\s-]*digit\s+(?=zip|post)/i, "")
      .replace(/\s+(?:as|in)\s+(?:an?\s+)?(?:\d|two|four|the\s+format|mm|month).*$/i, "")
      .replace(/\s+(?:entry\s+box|text\s*box|field|here|line)$/i, "")
      .trim()
    if (!part || /^\W*\d|\bdigits?\b|\bformat\b|^(?:number|street|house)\b.*\bstreet\b/i.test(part)) continue
    const a = askOf(part, set)
    // "Date of rehire. Enter date as mm/dd/yyyy" is no date of signing.
    if (!a && /\bdate\b/i.test(part)) otherDate = true
    // "Name of person. Last name" is somebody the form doesn't say more about.
    if (!a && /^(?:full\s+)?names?\s+of\b/i.test(part) && !roleOf(part)) stranger = true
    if (a && stranger && /name|^middleInitial$|^address$|^street$/i.test(a.kinds[0])) return null
    if (a && !(otherDate && a.kinds[0] === "date")) {
      found = a
      // "Date of birth. Enter date as …" goes on about the birthday.
      if (a.kinds[0] === "birthDate") otherDate = true
      // "Information about client. Name of entity" is the client's.
      if (a.role?.id === "signer" && role) found = { ...a, role, owner }
      else if (a.role) [role, owner] = [a.role, a.owner]
      continue
    }
    // A detail this doesn't know, such as "Enter Apartment Number", is what the field is for.
    if (part !== raw.trim() || /\b(?:date|number|name|code)\b/i.test(part)) {
      found = null
      if (part.length <= 60) continue
      return null
    }
    const r = personIn(part)
    if (r) {
      role = r
      owner = part
    }
  }
  return found && (found.role || !role ? found : { ...found, role, owner })
}

export const isSignKind = (k: string) => k === "signature" || k === "initials" || k === "signatureOverName"

// ---------- With what ----------

const detail = (set: SigSet, kind: string) => {
  const has = set.details.filter((d) => d.key.trim() && d.value.trim())
  const exact = has.find((d) => d.key.trim().toLowerCase() === kind.toLowerCase())
  return (exact || has.find((d) => conceptOf(d.key) === kind))?.value.trim() || ""
}

const PARTICLE = /^(?:de|del|dela|delos|da|dos|di|du|la|las|los|van|von|der|den|ter|bin|binti|ibn|al|st\.?|san|santa)$/i
const SUFFIX = /^(?:jr|sr|ii|iii|iv|phd|md|cpa|esq)\.?,?$/i

/**
 * A full name in parts, only when there is one way to read it: "Alex Santos", "Alex R. Santos",
 * "Alex de la Cruz". "Juan Miguel Santos" could be two given names, so it isn't split.
 */
export function splitName(full: string): { first: string; middle: string; last: string } | null {
  const comma = full.split(",").map((x) => x.trim())
  if (comma.length === 2 && comma[1] && !SUFFIX.test(comma[1])) {
    const given = comma[1].split(/\s+/)
    const mid = given.length > 1 && /^[A-Z]\.?$/.test(given[given.length - 1]) ? given.pop()! : ""
    return { first: given.join(" "), middle: mid, last: comma[0] }
  }
  const words = full
    .replace(/,/g, " ")
    .split(/\s+/)
    .filter((w) => w && !/^(?:mr|mrs|ms|dr|atty|engr|prof)\.?$/i.test(w))
  const suffix = words.length > 2 && SUFFIX.test(words[words.length - 1]) ? " " + words.pop() : ""
  if (words.length < 2) return null
  const at = words.findIndex((w, i) => i > 0 && i < words.length - 1 && PARTICLE.test(w))
  const last = at > 0 ? words.splice(at) : words.splice(-1)
  const middle = words.length > 1 && /^[A-Z]\.?$/.test(words[words.length - 1]) ? words.pop()! : ""
  if (words.length !== 1) return null
  return { first: words[0], middle, last: last.join(" ") + suffix }
}

const US_STATE = /^(?:A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|P[AR]|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])$/
const COUNTRY = /^(?:philippines|u\.?s\.?a?\.?|united\s+states(?:\s+of\s+america)?|canada|u\.?k\.?|united\s+kingdom|australia|new\s+zealand|singapore|india|ireland|malaysia|indonesia|hong\s+kong|japan|germany|france|spain)$/i
/** Part of a street address, not a town: "Apt 4B", "Unit 1203", "Brgy. San Roque". */
const IN_STREET = /^(?:apt|apartment|unit|suite|ste|room|rm|floor|flr|fl|bldg|building|tower|block|blk|lot|phase|brgy|barangay|village|subdivision|subd|p\.?\s?o\.?\s?box|#)\b|^#|\d/i

export type Address = { street: string; city: string; state: string; zip: string; country: string }
/**
 * An address written on one line, in the parts forms ask for: "500 Oak Ave, Apt 4, Springfield, IL 62704".
 * The city is only read when there's no doubt which part it is; the postcode at the end stands on its own.
 */
export function splitAddress(full: string): Address {
  const none = { street: "", city: "", state: "", zip: "", country: "" }
  let rest = full.replace(/\s*\n\s*/g, ", ").replace(/\s+/g, " ").trim()
  const parts = () => rest.split(",").map((p) => p.trim()).filter(Boolean)
  let country = ""
  let list = parts()
  if (list.length > 2 && COUNTRY.test(list[list.length - 1])) {
    country = list.pop()!
    rest = list.join(", ")
  }
  const z = /^(.*[a-z.)].*?)[\s,]+(\d{4,6}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}|[A-Z]\d[A-Z] ?\d[A-Z]\d)$/i.exec(rest)
  const zip = z ? z[2] : ""
  if (z) rest = z[1].replace(/[\s,]+$/, "")
  if (!rest.includes(",")) return { ...none, zip: "", country }
  let state = ""
  const st = /^(.*?)[\s,]+([A-Z]{2})$/.exec(rest)
  if (st && US_STATE.test(st[2])) {
    state = st[2]
    rest = st[1]
  } else if (/,\s*(?:metro\s+manila|ncr)$/i.test(rest)) {
    state = rest.slice(rest.lastIndexOf(",") + 1).trim()
    rest = rest.slice(0, rest.lastIndexOf(","))
  }
  list = parts()
  const last = list[list.length - 1] || ""
  const sure = list.length > 1 && !IN_STREET.test(last) && (list.length === 2 || !!state || /\bcity$/i.test(last) || list.slice(1, -1).every((p) => IN_STREET.test(p)))
  if (!sure) return { ...none, zip, country }
  return { street: list.slice(0, -1).join(", "), city: last, state, zip, country }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
/** A date somebody typed, such as a birthday, or null when it can be read two ways. */
export function readDate(text: string, order: DateOrder): Date | null {
  const t = text.trim().toLowerCase()
  const word = /^(?:([a-z]{3,9})\.?\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3,9})\.?),?\s+(\d{4})$/.exec(t)
  let y: number
  let m: number
  let d: number
  if (word) {
    m = MONTHS.indexOf((word[1] || word[4]).slice(0, 3)) + 1
    ;[d, y] = [+(word[2] || word[3]), +word[5]]
  } else {
    const n = /^(\d{1,4})[\s/.-]+(\d{1,2})[\s/.-]+(\d{1,4})$/.exec(t)
    if (!n) return null
    const [a, b, c] = [+n[1], +n[2], +n[3]]
    if (n[1].length === 4) [y, m, d] = [a, b, c]
    else if (n[3].length !== 4) return null
    else if (a > 12) [d, m, y] = [a, b, c]
    else if (b > 12) [m, d, y] = [a, b, c]
    else [m, d, y] = order === "dmy" ? [b, a, c] : [a, b, c]
  }
  const date = new Date(y, m - 1, d)
  return m && date.getMonth() === m - 1 && date.getDate() === d && y > 1000 ? date : null
}

const pad2 = (n: number) => String(n).padStart(2, "0")
/** The order the set writes numeric dates in. Dates written out follow the language they're written in. */
export const dateOrder = (set: SigSet): DateOrder => (set.dateFormat === "iso" ? "ymd" : set.dateFormat === "eu" || set.dateFormat === "dayMonth" ? "dmy" : "mdy")
/** Today as month, day and year in a given order, as digits. */
export function datePieces(order: DateOrder, year: 2 | 4 = 4, d = new Date()): string[] {
  const by = { m: pad2(d.getMonth() + 1), d: pad2(d.getDate()), y: year === 2 ? String(d.getFullYear()).slice(-2) : String(d.getFullYear()) }
  return [...order].map((k) => by[k as "m" | "d" | "y"])
}

/** The text for one thing a label asks for. Empty when the set doesn't have it. */
export function detailFor(set: SigSet, kind: string, ask?: Pick<Ask, "date" | "lastFirst">): string {
  if (kind === "date") return ask?.date ? datePieces(ask.date.order, ask.date.year).join(ask.date.sep) : formatDate(set.dateFormat)
  const own = detail(set, kind)
  if (kind === "name") {
    const first = detail(set, "firstName")
    const last = detail(set, "lastName")
    const loose = set.details.find((d) => d.value.trim() && /^(?:print|preferred|display|signer'?s?)\s+name$/i.test(d.key.trim()))
    const full = own || (first && last ? [first, detail(set, "middleName") || detail(set, "middleInitial"), last].filter(Boolean).join(" ") : loose?.value.trim() || "")
    if (!ask?.lastFirst) return full
    const p = first && last ? { first, middle: detail(set, "middleName") || detail(set, "middleInitial"), last } : splitName(full)
    return p ? `${p.last}, ${p.first}${p.middle ? " " + p.middle : ""}` : full
  }
  if (own && kind === "birthDate" && ask?.date) {
    const d = readDate(own, dateOrder(set))
    return d ? datePieces(ask.date.order, ask.date.year, d).join(ask.date.sep) : own
  }
  if (own) return own
  if (kind === "street" || kind === "city" || kind === "state" || kind === "zip" || kind === "country") return splitAddress(detail(set, "address"))[kind]
  if (/^(?:first|last)Name$|^middleInitial$/.test(kind)) {
    const middle = detail(set, "middleName")
    if (kind === "middleInitial" && middle) return middle[0]
    const p = splitName(detail(set, "name"))
    return !p ? "" : kind === "firstName" ? p.first : kind === "lastName" ? p.last : p.middle.replace(".", "")
  }
  return ""
}

/**
 * A value for rows of character boxes: a date as digits, and a number without its spaces and dashes. Boxes
 * in groups, as for "123-45-6789", each get their part. Null when it doesn't fit, so half a value is never written.
 */
export function forCells(value: string, kind: string, groups: number[], set: SigSet, ask?: Pick<Ask, "date">): string[] | null {
  const total = groups.reduce((a, b) => a + b, 0)
  const spread = (s: string) => {
    let at = 0
    return groups.map((n) => s.slice(at, (at += n)))
  }
  if (kind === "date" || kind === "birthDate") {
    const d = kind === "date" ? new Date() : readDate(value, dateOrder(set))
    if (!d || (total !== 8 && total !== 6)) return null
    return spread(datePieces(ask?.date?.order || dateOrder(set), total === 6 ? 2 : 4, d).join(""))
  }
  if (groups.length === 1 && [...value].length <= total) return [value]
  let tight = value.replace(/[\s().-]+/g, "")
  // A tax number's branch code of zeros, where the form has no room for one.
  if (kind === "tin" && tight.length === total + 3) tight = tight.replace(/000$/, "")
  if (!/\d/.test(value)) return null
  if (groups.length === 1) return tight.length <= total ? [tight] : null
  // A postcode without the four digits after the dash.
  if (kind === "zip" && tight.length <= groups[0]) return [tight, ...groups.slice(1).map(() => "")]
  if (tight.length === total) return spread(tight)
  const parts = value.split(/[\s().-]+/).filter(Boolean)
  return parts.length === groups.length && parts.every((p, i) => p.length <= groups[i]) ? parts : null
}

/** Several answers on one line, such as "Springfield, IL 62704". */
export function joinAnswers(kinds: string[], value: (k: string) => string): string {
  if (kinds.every((k) => /Name$|Initial$/.test(k))) return kinds.map(value).join(" ")
  return kinds.map((k, i) => (i ? (k === "zip" ? " " : ", ") : "") + value(k)).join("")
}

/** Whether the set can answer one of the things a label asks for. */
export const canFill = (set: SigSet, kind: string) =>
  kind === "signature" ? !!set.signature : kind === "initials" ? !!set.initials : kind === "signatureOverName" ? !!set.signature || !!detailFor(set, "name") : !!detailFor(set, kind)

/** What to call each detail when a form asks for one the set doesn't have. Boxes to tick, such as Sex, aren't typed. */
const DETAIL_NAMES: Record<string, string> = {
  name: "Name",
  firstName: "Name",
  lastName: "Name",
  middleName: "Middle name",
  email: "Email",
  phone: "Phone",
  fax: "Fax number",
  address: "Address",
  street: "Address",
  city: "Address",
  zip: "Address",
  company: "Company",
  jobTitle: "Job title",
  department: "Department",
  employeeNumber: "Employee number",
  birthDate: "Date of birth",
  birthPlace: "Place of birth",
  nationality: "Nationality",
  ssn: "Social Security number",
  tin: "Tax ID number",
  passport: "Passport number",
  website: "Website",
}
/** The detail to add for a kind the set can't fill, or null when it isn't one, or the set has it but not that part of it. */
export function detailToAdd(set: SigSet, kind: string): string | null {
  const name = DETAIL_NAMES[kind]
  return name && !set.details.some((d) => d.value.trim() && conceptOf(d.key) === conceptOf(name)) ? name : null
}
