import { S3Input, s3Settings } from '../../services/offsite'

export default defineEventHandler(async (event) => {
  const s3 = await bodyOf(event, S3Input)
  await connectOffsite({ provider: 's3', detail: s3.bucket, settings: s3Settings(s3) })
  return jobs().add('backup-test', null, {})
})
