import { forwardRef, type ComponentPropsWithoutRef } from "react";

export const ContrastTextarea = forwardRef<HTMLTextAreaElement, ComponentPropsWithoutRef<"textarea">>(
  function ContrastTextarea(props, ref) {
    return (
      <div className="multiline-editor">
        <textarea {...props} ref={ref} />
      </div>
    );
  },
);
