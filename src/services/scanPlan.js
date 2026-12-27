// Device states are normalized by the native camera. No camera restart or polling timer.
export function scanPlan({thermal=0,lowPower=false,empty=0,approaching=false,vehicle=false,confirmed=false}) {
  if (thermal>=4) return {pause:true};
  const constrained=thermal>=2 || lowPower;
  const idle=empty>=4 && !approaching;
  const search=approaching ? 260 : idle ? (constrained ? 1450 : 1100) : 450;
  const floor=thermal>=3 ? (vehicle ? 950 : 2200) : constrained ? (vehicle ? 400 : 900) : 0;
  return {
    delay:Math.max(floor,vehicle ? (confirmed ? 850 : 170) : search),
    attempts:thermal>=3 ? 1 : constrained ? 2 : 4,
    cooldown:constrained ? 2600 : 1500
  };
}

// Skip at most one expensive pass, only after four negative frames.
// Compare local changes rather than average brightness across the whole frame.
export function quietScene(before,after) {
  if(!before || before.length!==after.length)return false;
  let changed=0;
  for(let i=0;i<after.length;i+=4){
    const delta=Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2]);
    if(delta>42 && ++changed>=3)return false;
  }
  return true;
}
