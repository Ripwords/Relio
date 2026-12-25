import { getDb } from '../../../../../db/client'
import { listModels } from '../../../../lib/ai-service'
import { modelsOf } from '../../../../services/ai-services'

export default explainingFailures(async event => modelsOf(getDb(), encryptionKey(), idOf(event), service => listModels(service)))
