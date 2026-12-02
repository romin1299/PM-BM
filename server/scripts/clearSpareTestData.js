const path = require("path");
const fs = require("fs");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.join(__dirname, "../config.env") });

const SpareMaster = require("../model/spareMasterSchema");
const SpareMasterStockLedger = require("../model/spareMasterStockLedger");
const RequestSheetOfSpare = require("../model/requestSheetDataOfSpare");
const SpareIssuanceSummary = require("../model/spareIssuanceSummarySchema");
const SpareBudget = require("../model/spareBudgetSchema");
const SpareChangeRequest = require("../model/spareChangeRequestSchema");
const SpareDeleteRequest = require("../model/spareDeleteRequestSchema");
const SpareInventoryTarget = require("../model/spareInventoryTargetSchema");
const SpareCellInventoryTarget = require("../model/spareCellInventoryTargetSchema");
const ApprovalLogsSpareRequestSheet = require("../model/approvalLogsSpareRequestSheet");
const Plant = require("../model/plantSchema");
const {
  Maker,
  Supplier,
  Unit,
  PartGroup,
  VendorGroup,
  SupplierCategory,
} = require("../model/customizedFieldSchema");

/**
 * Clears the Spare module's own data from a deployed database.
 *
 * Only collections that belong to the Spare tab are emptied. Shared master
 * data and every PM / BM / CM collection are left untouched — plants,
 * sections, sub-sections, cells, lines, machines, users, PM/BM/CM request
 * sheets, email configuration, and the PM/BM/CM "spare" sub-features that
 * live in those tabs.
 *
 * Usage (from the server folder):
 *
 *   node scripts/clearSpareTestData.js
 *       Show what would be removed. Nothing is deleted. (Default.)
 *
 *   node scripts/clearSpareTestData.js --commit
 *       Actually delete the Spare data listed in the summary.
 *
 *   node scripts/clearSpareTestData.js --commit --include-configuration
 *       Also clear the Spare customised-field catalogues (makers, suppliers,
 *       units, part groups, vendor groups, supplier categories) and reset the
 *       plant-level Spare approval chains, order-tracking lead times and
 *       currency settings. Leave these out if the plant is already configured.
 *
 *   node scripts/clearSpareTestData.js --commit --keep-files
 *       Keep the uploaded files under server/spareDocuments and the temporary
 *       workbooks under server/spareMasterImports.
 *
 * Always take a database backup before running with --commit.
 */

const SPARE_COLLECTIONS = [
  { model: RequestSheetOfSpare, label: "Spare request sheets" },
  { model: SpareIssuanceSummary, label: "Spare issuance sheets" },
  { model: SpareMaster, label: "Stock-in parts master" },
  { model: mongoose.model("RecyclePartsMaster"), label: "Recycle parts master" },
  { model: mongoose.model("RepairedPartsMaster"), label: "Repaired parts master" },
  { model: SpareMasterStockLedger, label: "Spare stock ledger" },
  { model: SpareBudget, label: "Spare budgets" },
  { model: SpareChangeRequest, label: "Change requests" },
  { model: SpareDeleteRequest, label: "Delete requests" },
  { model: SpareInventoryTarget, label: "Inventory targets" },
  { model: SpareCellInventoryTarget, label: "Cell inventory targets" },
  { model: ApprovalLogsSpareRequestSheet, label: "Approval logs" },
];

const CONFIGURATION_COLLECTIONS = [
  { model: Maker, label: "Makers" },
  { model: Supplier, label: "Suppliers" },
  { model: Unit, label: "Units" },
  { model: PartGroup, label: "Part groups" },
  { model: VendorGroup, label: "Vendor groups" },
  { model: SupplierCategory, label: "Supplier categories" },
];

/**
 * Collections whose `requestSheetNoSpare` counter drives the auto-generated
 * Spare request-sheet number (the running number after "-SPARE-", prefixed by
 * the section / sub-section the line sits under). The current code keeps it on
 * the line; the hierarchy levels are checked too so a deployment that kept the
 * counter on a cell (or an older layout) is reset as well.
 */
const SHEET_NUMBER_COLLECTIONS = ["lines", "cells", "subsections", "sections"];

/** Spare order-tracking lead times stored on the plant (configuration). */
const SPARE_LEAD_TIME_KEYS = [
  "orderRSSubmittedToHODApproval",
  "HODApprovalToToolRoomApproval",
  "ToolroomApprovalToPRSubmittedByToolroomToPPD",
  "PRSubmittedByToolroomToPPDToPRAssignToAllBuyers",
  "PRAssignToAllBuyersToPOIssueToVendor",
  "POIssueToVendorToPartReceive",
  "localPOIssueToVendorToPartReceive",
  "importedPOIssueToVendorToPartReceive",
  "partReceiveToPartInspection",
  "partInspectionToMRNIssued",
  "MRNIssuedToMRNApproved",
];

/**
 * Spare-only folders. `spareDocuments` holds the drawings/attachments of the
 * Spare masters and request sheets; `spareMasterImports` holds the temporary
 * workbooks the Tool Room upload panel writes while an import runs (it clears
 * itself on the next normal run, but a crashed/restarted process can leave
 * copies behind).
 */
const SPARE_FILE_DIRS = [
  {
    dir: path.join(__dirname, "../spareDocuments"),
    label: "spareDocuments (drawings/attachments)",
  },
  {
    dir: path.join(__dirname, "../spareMasterImports"),
    label: "spareMasterImports (temporary workbooks)",
  },
];

const hasFlag = (name) => process.argv.includes(`--${name}`);

/** Every file below `dir`, recursively. */
const listFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
};

const formatBytes = (bytes) => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  return `${(bytes / 1024 ** exponent).toFixed(exponent ? 1 : 0)} ${units[exponent]}`;
};

const pad = (value, width) => String(value).padEnd(width);
const padStart = (value, width) => String(value).padStart(width);

const printCollectionTable = (rows, title) => {
  console.log(`\n${title}`);
  console.log(
    `  ${pad("Data", 30)} ${pad("Collection", 28)} ${padStart("Docs", 10)}`,
  );
  console.log(`  ${"-".repeat(30)} ${"-".repeat(28)} ${"-".repeat(10)}`);
  rows.forEach(({ label, collection, count }) =>
    console.log(
      `  ${pad(label, 30)} ${pad(collection, 28)} ${padStart(count, 10)}`,
    ),
  );
};

const run = async () => {
  const commit = hasFlag("commit");
  const includeConfiguration = hasFlag("include-configuration");
  const keepFiles = hasFlag("keep-files");

  if (mongoose.connection.readyState === 0)
    await mongoose.connect(process.env.DATABASE);

  const databaseName = mongoose.connection.name;
  const host = mongoose.connection.host;

  console.log("");
  console.log("Spare module test-data cleanup");
  console.log(`  database : ${databaseName} @ ${host}`);
  console.log(
    `  mode     : ${commit ? "COMMIT — data WILL be deleted" : "DRY RUN — nothing is deleted"}`,
  );
  console.log(
    "  keeps    : PM/BM/CM data, plants, sections, sub-sections, cells, lines, machines, users, email configuration",
  );

  const rows = [];
  for (const { model, label } of SPARE_COLLECTIONS) {
    rows.push({
      label,
      collection: model.collection.name,
      count: await model.countDocuments({}),
    });
  }

  const totalDocuments = rows.reduce((sum, row) => sum + row.count, 0);
  printCollectionTable(rows, "Spare data to clear:");
  console.log(`  ${pad("TOTAL", 30)} ${pad("", 28)} ${padStart(totalDocuments, 10)}`);

  if (includeConfiguration) {
    const configRows = [];
    for (const { model, label } of CONFIGURATION_COLLECTIONS) {
      configRows.push({
        label,
        collection: model.collection.name,
        count: await model.countDocuments({}),
      });
    }
    printCollectionTable(configRows, "Spare configuration to clear (--include-configuration):");
  } else {
    console.log("\nSpare configuration kept (use --include-configuration to clear it):");
    for (const { model, label } of CONFIGURATION_COLLECTIONS)
      console.log(
        `  ${pad(label, 30)} ${pad(model.collection.name, 28)} ${padStart(await model.countDocuments({}), 10)}`,
      );
    console.log(
      "  Plant Spare approval chains, lead times and currency settings",
    );
  }

  const plantsWithCounters = await Plant.countDocuments({
    $or: [
      { spareChangeRequestSeq: { $gt: 0 } },
      { spareDeleteRequestSeq: { $gt: 0 } },
      { spareMasterUniqueIDSeq: { $gt: 0 } },
    ],
  });

  // The auto-numbering counter each collection actually carries, if any.
  const sheetNumberCounters = [];
  for (const name of SHEET_NUMBER_COLLECTIONS) {
    const collection = mongoose.connection.db.collection(name);
    const carriesCounter = await collection.countDocuments({
      requestSheetNoSpare: { $exists: true },
    });
    if (!carriesCounter) continue;
    sheetNumberCounters.push({
      name,
      count: await collection.countDocuments({
        requestSheetNoSpare: { $gt: 0 },
      }),
    });
  }

  const filePlan = keepFiles
    ? []
    : SPARE_FILE_DIRS.map(({ dir, label }) => {
        const files = listFiles(dir);
        const bytes = files.reduce((sum, file) => {
          try {
            return sum + fs.statSync(file).size;
          } catch {
            return sum;
          }
        }, 0);
        return { dir, label, files, bytes };
      });

  console.log("\nAuto-numbering counters to reset:");
  console.log(
    `  ${pad("Plants (CR / DR / unique ID)", 38)} ${padStart(plantsWithCounters, 10)}`,
  );
  sheetNumberCounters.forEach(({ name, count }) =>
    console.log(
      `  ${pad(`Request-sheet sequence (${name})`, 38)} ${padStart(count, 10)}`,
    ),
  );

  console.log("\nFiles to remove:");
  if (keepFiles) console.log("  kept (--keep-files)");
  else
    filePlan.forEach(({ label, files, bytes }) =>
      console.log(
        `  ${pad(label, 44)} ${padStart(files.length, 6)} file(s)  ${formatBytes(bytes)}`,
      ),
    );

  if (!commit) {
    console.log(
      "\nDRY RUN complete. Nothing was deleted. Re-run with --commit to apply the cleanup.",
    );
    await mongoose.disconnect();
    return;
  }

  console.log("\nClearing Spare data…");
  for (const { model, label } of SPARE_COLLECTIONS) {
    const { deletedCount } = await model.deleteMany({});
    console.log(`  ${pad(label, 30)} ${padStart(deletedCount, 10)} removed`);
  }

  if (includeConfiguration) {
    console.log("Clearing Spare configuration…");
    for (const { model, label } of CONFIGURATION_COLLECTIONS) {
      const { deletedCount } = await model.deleteMany({});
      console.log(`  ${pad(label, 30)} ${padStart(deletedCount, 10)} removed`);
    }
    await Plant.updateMany(
      {},
      {
        $set: {
          // Lead times and currencies are Spare configuration; reset them to
          // their defaults together with the approval chains.
          ...Object.fromEntries(
            SPARE_LEAD_TIME_KEYS.map((key) => [`leadTime.${key}`, 0]),
          ),
          spareCurrenciesWithUnit: [],
        },
        $unset: {
          spareSheetDynamicApproval: "",
          spareIssuanceDynamicApproval: "",
        },
      },
    );
    console.log(
      "  Plant Spare approval chains, lead times and currencies reset",
    );
  }

  await Plant.updateMany(
    {},
    {
      $set: {
        spareChangeRequestSeq: 0,
        spareDeleteRequestSeq: 0,
        spareMasterUniqueIDSeq: 0,
      },
    },
  );
  for (const { name } of sheetNumberCounters) {
    await mongoose.connection.db
      .collection(name)
      .updateMany(
        { requestSheetNoSpare: { $gt: 0 } },
        { $set: { requestSheetNoSpare: 0 } },
      );
  }
  console.log("  Plant / request-sheet counters reset");

  if (!keepFiles) {
    for (const { dir, label, files } of filePlan) {
      for (const file of files) fs.rmSync(file, { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      if (files.length)
        console.log(`  ${pad(label, 44)} ${files.length} file(s) removed`);
    }
  }

  console.log(
    `\nDone. Cleared ${totalDocuments} Spare document(s) from ${databaseName}. PM/BM/CM data was not touched.`,
  );

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(`\nCleanup failed: ${error?.message ?? error}`);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
