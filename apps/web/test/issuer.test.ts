import { describe, expect, it } from 'vitest'
import { issuerKey, issuerNames } from '../shared/issuer'

describe('who issued a document', () => {
  it('is one issuer however LHDN is spelled', () => {
    const keys = ['Lembaga Hasil Dalam Negeri (Malaysia)', 'LHDN', 'LHDNM', 'HASiL', 'Inland Revenue Board', 'Inland Revenue Board of Malaysia', 'lembaga hasil dalam negeri malaysia', 'LHDN Malaysia'].map(issuerKey)
    expect(new Set(keys)).toEqual(new Set(['lhdn']))
  })

  it('knows the tax office by its full name with its short one, and by a branch of it', () => {
    const names = [
      'Lembaga Hasil Dalam Negeri Malaysia (LHDNM)', 'LHDNM - Lembaga Hasil Dalam Negeri Malaysia', 'Inland Revenue Board of Malaysia (IRBM)', 'IRBM', 'IRB Malaysia', 'HASiL Malaysia',
      'LEMBAGA HASIL DALAM NEGERI MALAYSIA', 'LHDNM Cawangan Shah Alam', 'Lembaga Hasil Dalam Negeri Malaysia, Cawangan Johor Bahru', 'LHDN Malaysia Pusat Bayaran Kuala Lumpur', 'Inland Revenue Board of Malaysia, Branch Kuching',
    ]
    expect(names.filter(name => issuerKey(name) !== 'lhdn')).toEqual([])
  })

  it('is not the tax office when its name is only part of another name', () => {
    // A staff co-operative, a sports club and a tax agent are named after the tax office. Their receipts are receipts.
    expect(issuerKey('Koperasi Kakitangan LHDN Berhad')).toBe('koperasi kakitangan lhdn')
    expect(issuerKey('Kelab Sukan Lembaga Hasil Dalam Negeri')).toBe('kelab sukan lembaga hasil dalam negeri')
    const others = ['Perunding Cukai LHDN Sdn Bhd', 'LHDN Tax Agents PLT', 'Hasil Tax Consultants Sdn Bhd', 'Inland Revenue Board Staff Club', 'Malaysia', 'Kedai Malaysia', 'Cawangan Shah Alam', 'LHDN Cafe Cawangan Dua', 'LHDN Cafe Kuching Branch']
    expect(others.filter(name => issuerKey(name) === 'lhdn')).toEqual([])
  })

  it('is one issuer with or without the company ending, dots, capitals and registration number', () => {
    const keys = ['Telco Mobile Sdn Bhd', 'TELCO MOBILE SDN. BHD. (12345-A)', 'Telco Mobile', 'telco mobile sendirian berhad', 'Telco Mobile Sdn Bhd (201901012345)', ' Telco  Mobile (M) Sdn. Bhd. '].map(issuerKey)
    expect(new Set(keys)).toEqual(new Set(['telco mobile']))
    expect(issuerKey('Contoso Berhad')).toBe(issuerKey('Contoso Bhd'))
  })

  it('keeps unrelated names apart', () => {
    expect(issuerKey('Telco Mobile Sdn Bhd')).not.toBe(issuerKey('Telco Fibre Sdn Bhd'))
    expect(issuerKey('Contoso Sdn Bhd')).not.toBe(issuerKey('Telco Mobile'))
    // A word LHDN goes by is not LHDN when it is part of another name.
    expect(issuerKey('Hasil Bumi Enterprise')).toBe('hasil bumi enterprise')
    expect(issuerKey('Klinik Seri Hasil')).not.toBe('lhdn')
  })

  it('is nobody without a name, and still somebody when the name is only an ending', () => {
    expect([issuerKey(null), issuerKey(undefined), issuerKey(''), issuerKey('  '), issuerKey('—')]).toEqual([null, null, null, null, null])
    expect(issuerKey('Sdn Bhd')).toBe('sdn bhd')
    expect(issuerKey('陈氏药房')).toBe('陈氏药房')
  })

  it('shows the commonest spelling, and the first one seen when they tie', () => {
    const names = issuerNames(['TELCO MOBILE SDN. BHD. (12345-A)', 'Telco Mobile Sdn Bhd', null, 'Telco Mobile Sdn Bhd', 'LHDN', 'Lembaga Hasil Dalam Negeri', ' LHDN ', 'Contoso Sdn Bhd', 'CONTOSO SDN BHD'])
    expect(Object.fromEntries(names)).toEqual({ 'telco mobile': 'Telco Mobile Sdn Bhd', 'lhdn': 'LHDN', 'contoso': 'Contoso Sdn Bhd' })
  })
})
