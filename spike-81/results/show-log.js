const L=require("fs").readFileSync(process.argv[2],"utf8").trim().split("\n").map(JSON.parse);
for(const o of L){ if(o.ev==="start"){console.log(JSON.stringify(o));continue}; if(o.ev==="MARK"){console.log("\n## "+o.label);continue}
 if(o.ev==="doc") console.log(`  doc ${o.doc}/${o.scheme} t=${o.t} r=${o.reason} act=${o.inActive} vis=${o.visible} sav=${o.inSave} sinceKb=${o.sinceKb} ch=${o.ch.map(c=>`[${c.s}-${c.e} del${c.del} ins${c.ins}/${c.insLines}]`).join("")}`);
 else if(o.ev==="sel") console.log(`  sel ${o.doc} t=${o.t} kind=${o.kind} act=${o.inActive} sinceChg=${o.sinceChange} ${JSON.stringify(o.after)}`);
 else console.log("  "+o.ev+" t="+o.t+" "+JSON.stringify({d:o.doc,r:o.reason,s:o.scheme,f:o.focused}));
}
