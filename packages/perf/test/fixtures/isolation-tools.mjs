// Copyright (c) the project owner
export function echo(input) {
  return input;
}

export async function hang() {
  setInterval(() => {}, 1_000);
  return new Promise(() => {});
}
