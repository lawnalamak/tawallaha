/** The details asked of a new partner, shared by the phone and email paths. */
import {
  ACCOUNT_TYPES,
  CITY_WORDS,
  NAME_WORDS,
  SERVICE_WORDS,
  validShortField,
  type AccountType,
} from '../../../../shared/contracts/partner'
import { useApp } from '../app/context'
import type { Dictionary } from '../i18n'
import { Field } from '../ui/core'

export type Profile = { type: AccountType; name: string; city: string; service: string }
export type Errors = Partial<
  Record<'name' | 'city' | 'service' | 'email' | 'phone' | 'agree' | 'permission' | 'form', string>
>
export const emptyProfile: Profile = { type: 'establishment', name: '', city: '', service: '' }

export function profileErrors(t: Dictionary, values: Profile): Errors {
  const found: Errors = {}
  if (!validShortField(values.name, NAME_WORDS)) found.name = t.error.short_field
  if (!validShortField(values.city, CITY_WORDS))
    found.city = validShortField(values.city, 32) ? t.error.words_city : t.error.short_field
  if (!validShortField(values.service, SERVICE_WORDS))
    found.service = validShortField(values.service, 32) ? t.error.words_service : t.error.short_field
  return found
}

export function PartnerFields<V extends Profile>({
  values,
  errors,
  onChange,
}: {
  values: V
  errors: Errors
  onChange: (next: V) => void
}) {
  const { t } = useApp()
  const set = (key: 'name' | 'city' | 'service') => (e: { target: { value: string } }) =>
    onChange({ ...values, [key]: e.target.value })
  return (
    <>
      <fieldset className="field">
        <legend>{t.auth.typeLabel}</legend>
        <div className="segmented">
          {ACCOUNT_TYPES.map((type) => (
            <label key={type}>
              <input
                type="radio"
                name="type"
                checked={values.type === type}
                onChange={() => onChange({ ...values, type })}
              />
              <span>{t.auth[type]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={t.auth.businessName} error={errors.name}>
        <input value={values.name} onChange={set('name')} maxLength={32} autoComplete="organization" />
      </Field>
      <div className="grid2">
        <Field label={t.common.city} error={errors.city}>
          <input
            value={values.city}
            onChange={set('city')}
            maxLength={32}
            autoComplete="address-level2"
          />
        </Field>
        <Field label={t.auth.service} hint={t.auth.serviceHint} error={errors.service}>
          <input value={values.service} onChange={set('service')} maxLength={32} />
        </Field>
      </div>
    </>
  )
}

export function ConsentBox({
  checked,
  error,
  onChange,
}: {
  checked: boolean
  error?: string
  onChange: (checked: boolean) => void
}) {
  const { t } = useApp()
  return (
    <div className="field">
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          aria-invalid={error ? true : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{t.auth.saveConsent}</span>
      </label>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
