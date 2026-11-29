import { createContext } from "react"

/** true while the PDF export captures the page: clusters are compact, long tables are cut to the top rows */
export const PdfCtx = createContext(false)
export const PDF_MAX_ROWS = 40
export const PDF_TOP_ROWS = 20
