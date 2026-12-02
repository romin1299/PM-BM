node scripts/importToolRoomMachineCodes.js --commit

mongodump --db DENSO-PM-BM --out backup

cd <path-to>/server
node scripts/clearSpareTestData.js

node scripts/clearSpareTestData.js --commit

node scripts/importSpareMaster.js "Old Master data/dbo_VM_PartsMaster-All Data31-08-2026.xlsx" --tm-no=89898

node scripts/importSpareMaster.js "Old Master data/dbo_VM_PartsMaster-All Data31-08-2026.xlsx" --commit --tm-no=89898

node scripts/generateReorderSheets.js --tm-no=89898
node scripts/generateReorderSheets.js --commit --tm-no=89898
