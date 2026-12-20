const PURCHASE_NOTE_PATTERN = /^\s*compra\s+no\s+(?:d[eé]bito|cr[eé]dito)\s*\|\s*(.+?)\s*$/iu;

class MerchantNoteExtractor {
  public extract(notes: string | null | undefined): string | undefined {
    if (!notes) {
      return undefined;
    }
    const descriptor = PURCHASE_NOTE_PATTERN.exec(notes)?.[1]?.trim();
    return descriptor === '' ? undefined : descriptor;
  }
}

export default MerchantNoteExtractor;
