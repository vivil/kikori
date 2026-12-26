import { useEffect, useRef, type ReactNode } from "react";
import { useTextOnly } from "../App";

/** Something most visitors do not need, behind its title. It opens by itself when the address names it. */
export function Fold({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!id) return;
    const open = () => {
      if (location.hash !== `#${id}` || !details.current) return;
      details.current.open = true;
      details.current.scrollIntoView();
    };
    open();
    addEventListener("hashchange", open);
    return () => removeEventListener("hashchange", open);
  }, [id]);
  if (useTextOnly()) {
    return (
      <div>
        <h3>{title}</h3>
        {children}
      </div>
    );
  }
  return (
    <details ref={details} id={id} className="fold">
      <summary>{title}</summary>
      <div className="fold__body">{children}</div>
    </details>
  );
}
