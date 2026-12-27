# Automatic document checks (phase 1)

When a driver uploads a licence, RC and insurance certificate, the server looks at each file before an admin does and
leaves a checklist on the admin's driver page. **It never approves or rejects anyone.** A person still presses the button.

## The idea

The driver already typed their licence number, plate and expiry dates. So the server does not have to *read* the document
to learn them; it only asks: *is the number they typed in the document?* That is much easier than reading unknown text, it
costs nothing per document, and it needs no AI service.

## What is checked

| Check | How | Result |
|---|---|---|
| The typed licence number, plate, expiry date and name are in the document | Reads the text inside a **PDF** (PDFs made by a computer, such as insurance certificates and DigiLocker downloads, carry exact text). Numbers are compared ignoring spaces, dashes and case; dates are found in the usual Indian written forms (`15/03/2027`, `15-Mar-2027`, `March 15, 2027`) | **matched** or **flagged** |
| The same file was uploaded by another driver, or as two of the driver's own documents | SHA-256 of the file as uploaded | flagged |
| The licence number and plate look like a usual Indian format | Pattern check (older licences differ, so this only flags) | flagged |
| A photo is too small (under 600 px on the short side) or blurry | Image size, and the variance of a Laplacian filter | flagged |
| A scanned PDF (no text) or a photo | Nothing in it can be read yet | **not checked** |

**A photo never shows "matched".** Reading text out of photos needs OCR, which is phase 2. Until then, for a photo the admin
checks the details by eye, and the page says so.

**"Not found" is a flag, never a rejection.** A flag means "look at this one". The checks are fast but not perfect, and a
missing match can be the document, the driver's typing, or the check itself. A check that crashes shows up as a note
and the others still run, so it can never stop a driver from applying.

## What it cannot tell

Whether a document is **genuine**, or exists in the official records. Only a government or KYC verification service can. The
admin remains the safeguard against forgeries.

## Smaller files

Photos are checked first, then shrunk for storage: turned upright, scaled so the longest side is at most 1400 px, saved as
WebP at quality 45, with all camera data removed (that includes the GPS position the phone wrote into the photo). A photo
of a few MB becomes tens to a few hundred KB (a synthetic test image went from 2.1 MB to 13 KB; real photos keep more
detail, so measure with your own). PDFs are stored as they are. The original is not kept, so a stored photo is the
compressed one. Change the two numbers if admins find a photo too soft:

```
DOCUMENT_IMAGE_MAX_EDGE=1400   # pixels, 300 to 4000
DOCUMENT_IMAGE_QUALITY=45      # 1 to 100, lower is smaller
```

## Where the code is

`backend/src/services/documents/`: `service.ts` (takes the uploads: check, shrink, store), `checks/` (one file per check, all
implementing `DocumentChecker`), `compress.ts`, `normalize.ts` (finding a known value in text), `repository.ts` (table
`document_checks`). To add a check (photo OCR in phase 2, a KYC API later) write one class with a `check(subject, claims)` method and add
it to the list at the bottom of `service.ts`. Nothing else changes.

## Not done yet

- Reading text from photos (phase 2). It needs Tesseract, and memory on a free 512 MB host has to be measured first.
- Real-photo tuning of the blur threshold (`BLUR_THRESHOLD`): it was set with synthetic images.
- Checks run when the driver submits. Documents uploaded before this feature show "no automatic checks were run".
