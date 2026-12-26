import { ReadingFailed, type CallOptions, type ServiceModel } from './ai-service'
import { askAboutText, askWith, type ModelAnswer } from './ask-model'
import { SAMPLE_TEXT, SAMPLE_TOTAL, SAMPLE_YEAR, samplePhoto } from './sample-receipt'

const read = ({ total }: ModelAnswer): boolean => Number(total) === Number(SAMPLE_TOTAL)

/** Reads a made-up receipt, first as a photo and then as text. Throws when the model manages neither. */
export async function checkModel(service: ServiceModel, options?: CallOptions): Promise<{ readsPhotos: boolean }> {
  const failed = new ReadingFailed('unreadable', 'This model could not read a sample receipt. Choose another model.')
  try {
    if (read(await askWith({ ...service, readsPhotos: true }, options)({ bytes: samplePhoto(), mime: 'image/jpeg', year: SAMPLE_YEAR, reliefs: [] }))) return { readsPhotos: true }
  }
  catch (error) {
    // Some services say "not found" or "bad request" when only the photo is the problem.
    if (!(error instanceof ReadingFailed) || (error.reason !== 'unreadable' && error.reason !== 'model')) throw error
  }
  try {
    if (read(await askAboutText(service, SAMPLE_TEXT, SAMPLE_YEAR, options))) return { readsPhotos: false }
  }
  catch (error) {
    throw error instanceof ReadingFailed && error.reason === 'unreadable' ? failed : error
  }
  throw failed
}
