// React の部品で、ポインターでしか操作できないもの (F54)。根の要素に付く React 自身の処理を、部品のキー操作と取り違えないかを確かめる。
import { useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [open, setOpen] = useState(false);
  return (
    <main>
      <h1>Menu</h1>
      <div id="opener" role="button" tabIndex={0} onPointerDown={() => setOpen(!open)}>
        Open menu
      </div>
      {open ? <p>Menu is open</p> : null}
      <p id="ready">Ready</p>
    </main>
  );
}

createRoot(document.getElementById("app")).render(<App />);
