import { Icon } from "./icon";

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true"><Icon name="heart" size={22} /></span>
      <h1>LiveSave</h1>
    </div>
  );
}
