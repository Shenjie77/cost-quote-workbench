'use client';
import { useFieldVariant } from './field-surface';
import { isNumericZero } from '@/lib/number-display';
import { formatMoney } from '@/lib/money';
import * as React from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';

import { cn } from '@/lib/utils';
import { fieldLayoutClassName } from '@/lib/ui-layout';

/** Monetary inputs format at rest; editing and callbacks keep the original numeric value and precision. */
function Input({
  className,
  type,
  money = false,
  variant = 'default',
  ...props
}: React.ComponentProps<'input'> & {
  money?: boolean;
  variant?: 'default' | 'grid' | 'search';
}) {
  const fieldVariant = useFieldVariant(variant);
  const [focused, setFocused] = React.useState(false);
  const numeric =
    money ||
    type === 'number' ||
    props.inputMode === 'decimal' ||
    props.inputMode === 'numeric';
  const zero =
    numeric &&
    !focused &&
    isNumericZero(props.value) &&
    props['aria-invalid'] !== true &&
    props['aria-invalid'] !== 'true';
  const displayed =
    money && !zero && !focused && props.value !== '' && props.value != null
      ? formatMoney(Number(String(props.value).replace(/,/g, '')))
      : props.value;
  const field = (
    <InputPrimitive
      type={money ? 'text' : type}
      data-slot="input"
      data-zero-display={zero || undefined}
      data-field-variant={fieldVariant}
      className={cn(
        'ui-input',
        fieldVariant === 'grid' && 'ui-input-grid',
        fieldVariant === 'search' && 'ui-input-search',
        !numeric && fieldLayoutClassName(className),
      )}
      {...props}
      value={displayed}
      inputMode={money ? 'decimal' : props.inputMode}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        props.onBlur?.(event);
        setFocused(false);
      }}
      onChange={(event) => {
        if (money) event.target.value = event.target.value.replace(/,/g, '');
        props.onChange?.(event);
      }}
    />
  );
  if (!numeric) return field;
  return (
    <span className={cn('ui-number-field', fieldLayoutClassName(className))}>
      {field}
      {zero && (
        <span aria-hidden="true" className="ui-number-zero">
          -
        </span>
      )}
    </span>
  );
}

export { Input };
