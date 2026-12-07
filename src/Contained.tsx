import { Component, type ReactNode } from "react";
import { logError } from "./error-log";

interface Props {
  // The part as a sentence starts it: "The sidebar".
  name: string;
  // What is still true, such as that the draft is kept.
  note?: string;
  // A different document or mode tries again on its own.
  resetKey?: string;
  className?: string;
  children: ReactNode;
}

// One part of the window that fails alone. App and its state stay up, so drafts, tabs, Save, and the menus keep
// working. A healthy part is rendered as it is, so wrapping it adds no mount.
export default class Contained extends Component<Props, { failed: boolean; key?: string }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: Props, state: { failed: boolean; key?: string }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey };
  }
  componentDidCatch(error: unknown) {
    logError(error, this.props.name.toLowerCase());
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className={"contained" + (this.props.className ? ` ${this.props.className}` : "")} role="alert">
      <p>{this.props.name} stopped working.{this.props.note ? ` ${this.props.note}` : ""}</p>
      <button className="standard" onClick={() => this.setState({ failed: false })}>Try again</button>
    </section>;
  }
}
