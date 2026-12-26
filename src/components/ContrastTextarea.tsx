import { forwardRef, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";

// WebView2 renders textarea contents in a separate scrolling layer. Only
// paint a mirror when the native single ink cannot cover both backgrounds.
export const ContrastTextarea = forwardRef<HTMLTextAreaElement, ComponentPropsWithoutRef<"textarea">>(
  function ContrastTextarea({ className, value, placeholder, ...props }, ref) {
    const mirror = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const layer = mirror.current!;
      const editor = layer.previousElementSibling as HTMLTextAreaElement;
      const align = () => {
        layer.style.width = editor.clientWidth + "px";
        layer.style.height = editor.clientHeight + "px";
        layer.scrollTop = editor.scrollTop;
        layer.scrollLeft = editor.scrollLeft;
      };
      const resize = new ResizeObserver(align);
      resize.observe(editor);
      editor.addEventListener("scroll", align);
      align();
      return () => {
        resize.disconnect();
        editor.removeEventListener("scroll", align);
      };
    }, []);
    return (
      <div className="multiline-editor">
        <textarea {...props} ref={ref} className={className} value={value} placeholder={placeholder} />
        <div aria-hidden="true" ref={mirror} className="editor-viewport">
          <div className={className + " editor-ink"}>{String(value || placeholder || "") + "\u200b"}</div>
        </div>
      </div>
    );
  },
);
