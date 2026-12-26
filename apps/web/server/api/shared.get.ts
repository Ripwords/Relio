import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../db/client'
import { documents } from '../../db/schema'
import { MAX_SHARE_FILES } from '../../shared/share'

const Query = z.object({ ids: z.string().transform(ids => ids.split(',')).pipe(z.array(zId).max(MAX_SHARE_FILES * 2)) })

/** Names the documents a share just added, wherever they are filed. */
export default defineEventHandler(event =>
  getDb().select({ id: documents.id, fileName: documents.fileName, personId: documents.personId, year: documents.year })
    .from(documents).where(inArray(documents.id, queryOf(event, Query).ids)))
