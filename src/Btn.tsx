import { useId, type ButtonHTMLAttributes } from "react";

// A button that can be off and still reachable. With `why` it takes aria-disabled instead
// of disabled, so the keyboard can land on it, and its reason is read as its description.
export default function Btn({ why, onClick, title, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & { why?: string }) {
  const id = useId();
  return <>
    <button {...rest} title={why ?? title} aria-disabled={why ? true : undefined} aria-describedby={why ? id : undefined} onClick={why ? undefined : onClick} />
    {why && <span id={id} className="visually-hidden">{why}</span>}
  </>;
}

/** Whether a click landed on a control that is off, so a parent's own click handler can leave it alone. */
export const isOff = (target: EventTarget | null) => !!(target as Element | null)?.closest?.('[aria-disabled="true"]');
