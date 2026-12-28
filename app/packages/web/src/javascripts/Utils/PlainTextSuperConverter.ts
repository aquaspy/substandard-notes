import { SuperConverterServiceInterface } from '@standardnotes/files'

/**
 * Substandard Notes ships plain-text notes only. This stub satisfies the
 * SuperConverterServiceInterface used by import/backup flows without
 * pulling in the Super Editor: nothing is a valid Super string, and
 * conversions pass text through unchanged.
 */
export class PlainTextSuperConverter implements SuperConverterServiceInterface {
  isValidSuperString(): boolean {
    return false
  }

  async convertSuperStringToOtherFormat(superString: string): Promise<string> {
    return superString
  }

  convertOtherFormatToSuperString(otherFormatString: string): string {
    return otherFormatString
  }

  getEmbeddedFileIDsFromSuperString(): string[] {
    return []
  }
}
