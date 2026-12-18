// A save can land while a read is in flight. A response's arrival time cannot
// tell us whether its rows included that save; only its starting time can.
export function shouldRecheckConfirmedSave(stamp:number, readStartedAt:number, attemptedStamp:number) {
  return Number.isSafeInteger(stamp) && stamp>0 && stamp>attemptedStamp && stamp>=readStartedAt;
}
