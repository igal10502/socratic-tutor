// The pdf.js worker bundle has no type declarations; importing it only runs its
// side effect (it sets globalThis.pdfjsWorker so pdf.js runs in the current thread).
declare module 'pdfjs-dist/build/pdf.worker.min.mjs'
