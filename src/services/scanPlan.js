// Device states are normalized by the native camera. No camera restart or polling timer.
export function scanPlan({thermal=0,lowPower=false,empty=0,approaching=false,vehicle=false,confirmed=false}) {
  if (thermal>=4) return {pause:true};
  const constrained=thermal>=2 || lowPower;
  const idle=empty>=4 && !approaching;
  const search=approaching ? 260 : idle ? 1250 : 450;
  const floor=thermal>=3 ? (vehicle ? 850 : 1800) : constrained ? (vehicle ? 400 : 900) : 0;
  return {
    delay:Math.max(floor,vehicle ? (confirmed ? 750 : 150) : search),
    attempts:thermal>=3 ? 1 : constrained ? 2 : 4,
    cooldown:constrained ? 2600 : 1500
  };
}
