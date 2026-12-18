/** A one-page form for the tour, drawn here so the app ships no extra file. */
export async function practiceForm(): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = PDFLib
  const pdf = await PDFDocument.create()
  pdf.setTitle("Practice form")
  pdf.setCreator("Smart Sign")
  const page = pdf.addPage([612, 792])
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.07, 0.09, 0.2)
  const soft = rgb(0.35, 0.38, 0.48)
  const rule = rgb(0.62, 0.65, 0.74)

  page.drawText("Practice form", { x: 72, y: 700, size: 24, font: bold, color: ink })
  page.drawText("Try Smart Sign here. This form is only on your Mac, and nothing you write on it is sent anywhere.", {
    x: 72,
    y: 676,
    size: 10.5,
    font: regular,
    color: soft,
  })
  page.drawLine({ start: { x: 72, y: 656 }, end: { x: 540, y: 656 }, thickness: 0.75, color: rule })

  const fields = ["Full name", "Email", "Date", "Favourite snack"]
  fields.forEach((label, i) => {
    const y = 600 - i * 52
    // Labels end where their line starts, as in "Full name ______", so Smart Fill knows which line is whose.
    const w = regular.widthOfTextAtSize(label, 11)
    page.drawText(label, { x: 176 - w, y, size: 11, font: regular, color: ink })
    page.drawLine({ start: { x: 184, y: y - 3 }, end: { x: 540, y: y - 3 }, thickness: 0.75, color: rule })
  })

  page.drawText("I agree to try every button at least once.", { x: 72, y: 372, size: 11, font: regular, color: ink })
  page.drawRectangle({ x: 72, y: 340, width: 11, height: 11, borderColor: ink, borderWidth: 0.9 })
  page.drawText("Yes, even the shapes.", { x: 92, y: 341.5, size: 11, font: regular, color: ink })

  page.drawLine({ start: { x: 72, y: 230 }, end: { x: 330, y: 230 }, thickness: 0.75, color: ink })
  page.drawText("Signature", { x: 72, y: 214, size: 9.5, font: regular, color: soft })
  page.drawLine({ start: { x: 380, y: 230 }, end: { x: 540, y: 230 }, thickness: 0.75, color: ink })
  page.drawText("Initials", { x: 380, y: 214, size: 9.5, font: regular, color: soft })

  page.drawText("Smart Sign  ·  Practice form", { x: 72, y: 60, size: 8.5, font: regular, color: rule })
  return pdf.save()
}
