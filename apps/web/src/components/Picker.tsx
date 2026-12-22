import type { ReactNode } from 'react';
import { Dropdown, type DropdownProps } from './Dropdown';
import '../styles/picker.css';

/** What a screen shows, at its top: a `Picker` for each choice. */
export function Pickers({ children }: { children: ReactNode }) {
  return <div className="pickers">{children}</div>;
}

type PickerProps<T extends string> = Pick<
  DropdownProps<T>,
  'id' | 'value' | 'options' | 'name' | 'disabled' | 'onChange'
> & {
  /** What is picked, for a screen reader: the pill shows only the chosen option. */
  label: string;
};

/** A pill that picks what the whole screen shows, such as its tax year: "2026-27 ▾". */
export function Picker<T extends string>(props: PickerProps<T>) {
  return (
    <div className="picker">
      <Dropdown {...props} className="picker__button">
        {props.name(props.value)} <span aria-hidden="true">▾</span>
      </Dropdown>
    </div>
  );
}
