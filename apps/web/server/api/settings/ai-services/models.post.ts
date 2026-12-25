import { listModels } from '../../../lib/ai-service'
import { checkedAddress } from '../../../services/ai-services'

/** The models a key can use, before the service is saved. */
export default explainingFailures(async (event) => {
  const account = await bodyOf(event, zAiAccount)
  return listModels({ ...account, address: checkedAddress(account) })
})
