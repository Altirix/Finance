import { useId } from 'react';
import '../styles/segments.css';

interface SegmentsProps<T extends string> {
  /** What is chosen, for a screen reader. */
  label: string;
  value: T;
  options: readonly T[];
  text: (option: T) => string;
  /** The full words of a short text, such as "3 months" for "3M". */
  name?: (option: T) => string;
  onChange: (option: T) => void;
}

/** One choice out of a few short ones, all in view. */
export function Segments<T extends string>(props: SegmentsProps<T>) {
  const group = useId();
  return (
    <fieldset className="segments">
      <legend className="sr-only">{props.label}</legend>
      {props.options.map((option) => (
        <label key={option} className="segments__option">
          <input
            type="radio"
            className="segments__input"
            name={group}
            aria-label={props.name?.(option)}
            checked={option === props.value}
            onChange={() => props.onChange(option)}
          />
          <span>{props.text(option)}</span>
        </label>
      ))}
    </fieldset>
  );
}
