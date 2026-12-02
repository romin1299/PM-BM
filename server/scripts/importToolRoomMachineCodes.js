const path = require("path");
const fs = require("fs");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const ExcelJS = require("exceljs");

dotenv.config({ path: path.join(__dirname, "../config.env") });

const Machine = require("../model/machineSchema");

/**
 * Loads the plant's legacy machine numbers into `Machine.toolRoomMachineCode`.
 *
 * The client's previous system numbered machines differently (the "TOOL ROOM
 * M/C NO." column), while IMOPS uses the "ACTUAL M/C NO." column. Legacy Spare
 * master workbooks may name a machine by either number, so each machine stores
 * both: `machine_code` stays the current number the UI shows, and
 * `toolRoomMachineCode` keeps the old one for import matching.
 *
 * Usage (from the server folder):
 *
 *   node scripts/importToolRoomMachineCodes.js
 *       Dry run: report what would be mapped and write the pending-machines
 *       workbook beside the source file. Nothing is written to the database.
 *
 *   node scripts/importToolRoomMachineCodes.js --commit
 *       Write the tool-room numbers onto the machines.
 *
 *   node scripts/importToolRoomMachineCodes.js --commit --file="Old Master data/machine no list for spps.xlsx"
 *       Use a different workbook. `--sheet="name"` picks a sheet; otherwise the
 *       first sheet containing both headers is used.
 *
 * The pending-machines workbook is always written into the same folder as the
 * machine-list input file, named "tool-room-machine-code-pending.xlsx".
 * A two-column Notepad-friendly list (ACTUAL M/C NO. and TOOL ROOM M/C NO.) is
 * written beside it as "tool-room-machine-code-pending.txt". Both files are
 * overwritten on every run so they cannot accumulate on the server.
 *
 * The match key is ACTUAL M/C NO. against `machine_code`. A current number that
 * matches several catalogue machines is applied to all of them. Rows whose
 * current number is missing from the catalogue, and rows missing either number,
 * are reported as pending rather than guessed.
 */

const DEFAULT_FILE = path.join(
  __dirname,
  "../Old Master data/machine no list for spps.xlsx",
);
const DEFAULT_REPORT_NAME = "tool-room-machine-code-pending.xlsx";
const DEFAULT_TEXT_NAME = "tool-room-machine-code-pending.txt";
const HEADER_SCAN_ROWS = 25;
const REPORT_LIMIT = 20;

const flag = (name) =>
  process.argv
    .find((argument) => argument.startsWith(`--${name}=`))
    ?.split("=")
    .slice(1)
    .join("=");

/** Header text with punctuation/spacing removed: "TOOL ROOM M/C NO." -> TOOLROOMMCNO. */
const normalizeHeader = (value) =>
  String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** A cell as plain text, including rich text / formula results. */
const cellText = (cell) => {
  const value = cell?.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    if (value.result !== undefined && value.result !== null)
      return String(value.result);
    if (Array.isArray(value.richText))
      return value.richText.map((part) => part?.text ?? "").join("");
    if (value instanceof Date) return value.toISOString();
    return "";
  }
  return String(value);
};

/**
 * Machine codes are compared without regard to spacing: the workbook writes
 * "M-EN-VC-VSY-1 -05-010" where the catalogue holds "...-1-05-010".
 */
const normalizeCode = (value) =>
  String(value ?? "").toUpperCase().replace(/\s+/g, "");

const formatList = (items) => {
  if (!items.length) return "  (none)";
  const shown = items.slice(0, REPORT_LIMIT).map((item) => `  - ${item}`);
  if (items.length > REPORT_LIMIT)
    shown.push(`  ...and ${items.length - REPORT_LIMIT} more`);
  return shown.join("\n");
};

/** Locate the header row, the two code columns and the context columns. */
const findHeader = (sheet) => {
  const maxRow = Math.min(sheet.rowCount, HEADER_SCAN_ROWS);

  for (let rowNumber = 1; rowNumber <= maxRow; rowNumber++) {
    const row = sheet.getRow(rowNumber);
    let toolRoomColumn = null;
    let actualColumn = null;
    const context = {};

    for (let column = 1; column <= sheet.columnCount; column++) {
      const header = normalizeHeader(cellText(row.getCell(column)));

      if (
        !toolRoomColumn &&
        [
          "TOOLROOMMCNO",
          "TOOLROOMMACHINENO",
          "TOOLROOMNO",
          "TOOLROOMMACHINE",
        ].includes(header)
      )
        toolRoomColumn = column;

      if (
        !actualColumn &&
        ["ACTUALMCNO", "ACTUALMACHINENO", "ACTUALNO", "ACTUALMACHINE"].includes(
          header,
        )
      )
        actualColumn = column;

      const contextAliases = {
        sn: ["SN"],
        area: ["AREA"],
        productName: ["PRODUCTNAME"],
        lineName: ["LINENAME"],
        machineName: ["MCNAME", "MACHINENAME"],
      };
      for (const [key, aliases] of Object.entries(contextAliases))
        if (!context[key] && aliases.includes(header)) context[key] = column;
    }

    if (toolRoomColumn && actualColumn)
      return { headerRow: rowNumber, toolRoomColumn, actualColumn, context };
  }

  return null;
};

const rowContext = (row, header, oldCode, actualCode) => {
  const value = (key) =>
    header.context?.[key] ? cellText(row.getCell(header.context[key])).trim() : "";
  return {
    excelRow: row.number,
    sn: value("sn"),
    area: value("area"),
    productName: value("productName"),
    lineName: value("lineName"),
    machineName: value("machineName"),
    oldCode,
    actualCode,
  };
};

const pendingRow = ({ issue, context = {}, detail = "", catalogue = "" }) => ({
  issue,
  excelRow: context.excelRow ?? "",
  sn: context.sn ?? "",
  area: context.area ?? "",
  productName: context.productName ?? "",
  lineName: context.lineName ?? "",
  machineName: context.machineName ?? "",
  oldCode: context.oldCode ?? "",
  actualCode: context.actualCode ?? "",
  detail,
  catalogue,
});

const catalogueLabel = (machines) =>
  machines
    .map((machine) => `${machine.machine_code} — ${machine.machine_name ?? ""}`.trim())
    .join("; ");

/** Writes the pending / remaining machines workbook. */
const writePendingReport = async ({
  reportPath,
  absolutePath,
  sheetName,
  headerRow,
  databaseName,
  summary,
  pending,
  ignored = [],
  clears = [],
}) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "IMOPS";
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { header: "Item", key: "item", width: 44 },
    { header: "Value", key: "value", width: 24 },
  ];
  summarySheet.getRow(1).font = { bold: true };
  [
    ["Source file", absolutePath],
    ["Sheet", sheetName],
    ["Header row", headerRow],
    ["Database", databaseName],
    ["Generated", new Date().toISOString()],
    ["", ""],
    ["Rows with both codes", summary.rowsWithCodes],
    ["Machines matched", summary.matched],
    ["Already correct", summary.alreadyCorrect],
    ["Machines to update", summary.toUpdate],
    ["Pending / remaining rows", pending.length],
    ["Duplicate rows ignored (first kept)", summary.ignoredDuplicates],
    [
      "Duplicate catalogue assignments to clear",
      summary.duplicateAssignmentsCleared,
    ],
    ["", ""],
    ["ACTUAL M/C NO. not in catalogue", summary.unmatchedActual],
    ["Ambiguous ACTUAL M/C NO. (assigned to all matches)", summary.ambiguousAssigned],
    ["Rows missing TOOL ROOM M/C NO.", summary.missingOldCode],
    ["Rows missing ACTUAL M/C NO.", summary.missingActualCode],
    ["", ""],
    [
      "Next steps",
      "Add the missing machines, correct the reported rows, then re-run with --commit.",
    ],
  ].forEach(([item, value]) => summarySheet.addRow({ item, value }));

  const addRowsSheet = (name, rows) => {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = [
      { header: "Issue", key: "issue", width: 34 },
      { header: "Excel Row", key: "excelRow", width: 10 },
      { header: "SN", key: "sn", width: 8 },
      { header: "AREA", key: "area", width: 14 },
      { header: "PRODUCT NAME", key: "productName", width: 16 },
      { header: "LINE NAME", key: "lineName", width: 18 },
      { header: "M/C NAME", key: "machineName", width: 40 },
      { header: "TOOL ROOM M/C NO.", key: "oldCode", width: 20 },
      { header: "ACTUAL M/C NO.", key: "actualCode", width: 28 },
      { header: "Detail", key: "detail", width: 50 },
      { header: "Catalogue machines", key: "catalogue", width: 52 },
    ];
    const head = sheet.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    rows.forEach((row) => sheet.addRow(row));
  };

  addRowsSheet("Pending Machines", pending);
  addRowsSheet("Ignored Duplicates", ignored);

  const clearedSheet = workbook.addWorksheet("Duplicate Assignments Cleared");
  clearedSheet.columns = [
    { header: "Machine Code", key: "machineCode", width: 30 },
    { header: "Machine Name", key: "machineName", width: 44 },
    { header: "Current Tool Room Code", key: "oldCode", width: 24 },
    { header: "Reason", key: "reason", width: 60 },
  ];
  const clearedHead = clearedSheet.getRow(1);
  clearedHead.font = { bold: true, color: { argb: "FFFFFFFF" } };
  clearedHead.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1F4E78" },
  };
  clearedSheet.views = [{ state: "frozen", ySplit: 1 }];
  clears.forEach((machine) =>
    clearedSheet.addRow({
      machineCode: machine.machine_code,
      machineName: machine.machine_name ?? "",
      oldCode: machine.toolRoomMachineCode ?? "",
      reason: "A row higher in the sheet already claimed this tool-room number.",
    }),
  );

  // Always overwrite the same report file — the server has limited space.
  const temporaryPath = `${reportPath}.${process.pid}.tmp.xlsx`;
  await workbook.xlsx.writeFile(temporaryPath);

  try {
    fs.renameSync(temporaryPath, reportPath);
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    if (["EBUSY", "EPERM", "EACCES"].includes(error.code))
      throw new Error(
        `Cannot overwrite ${reportPath}. Close it if it is open, then run again.`,
      );
    throw error;
  }

  return reportPath;
};

/**
 * Writes the pending rows as just the two machine-number columns, so the list
 * can be opened directly in Notepad and shared without the diagnosis columns.
 */
const writePendingText = async ({ filePath, pending }) => {
  const lines = [
    "ACTUAL M/C NO.\tTOOL ROOM M/C NO.",
    ...pending.map((row) => `${row.actualCode}\t${row.oldCode}`),
  ];

  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${lines.join("\r\n")}\r\n`, "utf8");

  try {
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    if (["EBUSY", "EPERM", "EACCES"].includes(error.code))
      throw new Error(
        `Cannot overwrite ${filePath}. Close it if it is open, then run again.`,
      );
    throw error;
  }

  return filePath;
};

/** Remove timestamped reports left behind by older versions of this script. */
const removeOldTimestampedReports = (directory) => {
  let removed = 0;
  for (const name of fs.readdirSync(directory)) {
    if (
      !/^tool-room-machine-code-pending-\d{4}-\d{2}-\d{2}T.*\.(xlsx|txt)$/i.test(
        name,
      )
    )
      continue;
    try {
      fs.rmSync(path.join(directory, name), { force: true });
      removed += 1;
    } catch {
      // A locked leftover will be retried on the next run.
    }
  }
  return removed;
};

const run = async () => {
  const commit = process.argv.includes("--commit");
  const filePath = flag("file") || DEFAULT_FILE;
  const requestedSheet = flag("sheet");
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.join(__dirname, "..", filePath);

  if (!fs.existsSync(absolutePath))
    throw new Error(`Workbook not found: ${absolutePath}`);

  const removedOldReports = removeOldTimestampedReports(
    path.dirname(absolutePath),
  );
  if (removedOldReports)
    console.log(
      `Removed ${removedOldReports} old timestamped report file(s).`,
    );

  if (mongoose.connection.readyState === 0)
    await mongoose.connect(process.env.DATABASE);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(absolutePath);

  const sheets = requestedSheet
    ? workbook.worksheets.filter((sheet) => sheet.name === requestedSheet)
    : workbook.worksheets.filter((sheet) => sheet.state === "visible");

  if (requestedSheet && !sheets.length)
    throw new Error(`Sheet "${requestedSheet}" not found in ${absolutePath}`);

  let header = null;
  let sheet = null;
  for (const candidate of sheets) {
    header = findHeader(candidate);
    if (header) {
      sheet = candidate;
      break;
    }
  }

  if (!header)
    throw new Error(
      `No sheet has both "TOOL ROOM M/C NO." and "ACTUAL M/C NO." columns (checked ${sheets.length} sheet(s))`,
    );

  console.log("");
  console.log("Tool-room machine number import");
  console.log(`  database : ${mongoose.connection.name} @ ${mongoose.connection.host}`);
  console.log(`  file     : ${absolutePath}`);
  console.log(
    `  sheet    : ${sheet.name} (header row ${header.headerRow}, tool-room col ${header.toolRoomColumn}, actual col ${header.actualColumn})`,
  );
  console.log(
    `  mode     : ${commit ? "COMMIT — machines WILL be updated" : "DRY RUN — nothing is written to the database"}`,
  );

  const machines = await Machine.find(
    {},
    { machine_code: 1, toolRoomMachineCode: 1, machine_name: 1 },
  ).lean();

  /** machine_code (normalized) -> machines carrying it. */
  const byActualCode = new Map();
  machines.forEach((machine) => {
    const key = normalizeCode(machine.machine_code);
    if (!key) return;
    if (!byActualCode.has(key)) byActualCode.set(key, []);
    byActualCode.get(key).push(machine);
  });

  const changes = new Map(); // machine id -> { machine, oldCode, actualCode }
  const alreadyCorrect = [];
  const pending = [];
  /**
   * Repeats are resolved by sheet order: the first row (top to bottom) that
   * maps to a catalogue machine claims both its ACTUAL and its TOOL ROOM
   * number. Later rows carrying either number are ignored, not treated as
   * conflicts.
   */
  const firstByActual = new Map(); // normalized actual -> { row, oldCode }
  const firstByOld = new Map(); // normalized old -> { row, actualCode }
  const winners = []; // { machine, oldCode, actualCode } — first valid row per pair
  const ignored = [];
  const missingOldCode = [];
  const missingActualCode = [];
  let rowsWithCodes = 0;
  let ambiguousAssigned = 0;

  for (
    let rowNumber = header.headerRow + 1;
    rowNumber <= sheet.rowCount;
    rowNumber++
  ) {
    const row = sheet.getRow(rowNumber);
    const oldCode = cellText(row.getCell(header.toolRoomColumn)).trim();
    const actualCode = cellText(row.getCell(header.actualColumn)).trim();

    if (!oldCode && !actualCode) continue;

    const context = rowContext(row, header, oldCode, actualCode);

    if (!oldCode) {
      missingOldCode.push(`row ${rowNumber}: ${actualCode}`);
      pending.push(
        pendingRow({
          issue: "Missing TOOL ROOM M/C NO.",
          context,
          detail: "The row has a current number but no legacy tool-room number.",
        }),
      );
      continue;
    }
    if (!actualCode) {
      missingActualCode.push(`row ${rowNumber}: ${oldCode}`);
      pending.push(
        pendingRow({
          issue: "Missing ACTUAL M/C NO.",
          context,
          detail: "The row has a legacy number but no current machine number.",
        }),
      );
      continue;
    }

    rowsWithCodes += 1;

    const matches = byActualCode.get(normalizeCode(actualCode)) ?? [];

    if (!matches.length) {
      pending.push(
        pendingRow({
          issue: "ACTUAL M/C NO. not in catalogue",
          context,
          detail: `No machine has machine_code "${actualCode}".`,
        }),
      );
      continue;
    }

    const actualKey = normalizeCode(actualCode);
    const oldKey = normalizeCode(oldCode);

    const seenActual = firstByActual.get(actualKey);
    if (seenActual) {
      ignored.push(
        pendingRow({
          issue: "Duplicate row ignored (first occurrence kept)",
          context,
          detail: `ACTUAL M/C NO. already mapped on Excel row ${seenActual.row} to "${seenActual.oldCode}".`,
          catalogue: catalogueLabel(matches),
        }),
      );
      continue;
    }

    const seenOld = firstByOld.get(oldKey);
    if (seenOld) {
      ignored.push(
        pendingRow({
          issue: "Duplicate row ignored (first occurrence kept)",
          context,
          detail: `TOOL ROOM M/C NO. already used on Excel row ${seenOld.row} for "${seenOld.actualCode}".`,
          catalogue: catalogueLabel(matches),
        }),
      );
      continue;
    }

    firstByActual.set(actualKey, { row: rowNumber, oldCode });
    firstByOld.set(oldKey, { row: rowNumber, actualCode });

    // A current number shared by several catalogue machines is applied to all
    // of them; the plant treats those as the same physical machine group.
    if (matches.length > 1) ambiguousAssigned += 1;

    for (const machine of matches) {
      const machineId = String(machine._id);
      winners.push({ machine, oldCode, actualCode });

      if (String(machine.toolRoomMachineCode ?? "").trim() === oldCode) {
        alreadyCorrect.push(`${machine.machine_code} = ${oldCode}`);
        continue;
      }

      changes.set(machineId, { machine, oldCode, actualCode });
    }
  }

  /**
   * A previous run (before FIFO) may have written the same tool-room number to
   * several machines. Only the FIFO winner(s) may keep it; the others are
   * cleared. A number intentionally shared by an ambiguous current number keeps
   * every machine that matched.
   */
  const winnersByOldKey = new Map();
  winners.forEach(({ machine, oldCode }) => {
    const key = normalizeCode(oldCode);
    if (!winnersByOldKey.has(key)) winnersByOldKey.set(key, new Set());
    winnersByOldKey.get(key).add(String(machine._id));
  });
  const clears = machines.filter((machine) => {
    const current = normalizeCode(machine.toolRoomMachineCode);
    if (!current) return false;
    const winnerIds = winnersByOldKey.get(current);
    return winnerIds && !winnerIds.has(String(machine._id));
  });

  console.log("\nSummary:");
  console.log(`  rows with both codes             ${rowsWithCodes}`);
  console.log(
    `  machines matched                 ${alreadyCorrect.length + changes.size}`,
  );
  console.log(`  already correct                  ${alreadyCorrect.length}`);
  console.log(`  to update                        ${changes.size}`);
  console.log(`  duplicate rows ignored           ${ignored.length}`);
  console.log(`  duplicate assignments to clear   ${clears.length}`);
  console.log(`  pending / remaining rows         ${pending.length}`);
  console.log(
    `  ACTUAL M/C NO. not in catalogue  ${pending.filter((row) => row.issue === "ACTUAL M/C NO. not in catalogue").length}`,
  );
  console.log(
    `  ambiguous assigned to all        ${ambiguousAssigned}`,
  );
  console.log(`  rows missing TOOL ROOM M/C NO.   ${missingOldCode.length}`);
  console.log(`  rows missing ACTUAL M/C NO.      ${missingActualCode.length}`);

  const unmatched = pending
    .filter((row) => row.issue === "ACTUAL M/C NO. not in catalogue")
    .map((row) => `${row.actualCode} (old ${row.oldCode})`);

  if (unmatched.length)
    console.log(
      `\nACTUAL M/C NO. not found in the catalogue:\n${formatList(unmatched)}`,
    );
  if (ignored.length)
    console.log(
      `\nDuplicate rows ignored (first occurrence kept):\n${formatList(
        ignored.map((row) => `row ${row.excelRow}: ${row.detail}`),
      )}`,
    );
  if (clears.length)
    console.log(
      `\nDuplicate catalogue assignments that will be cleared:\n${formatList(
        clears.map(
          (machine) =>
            `${machine.machine_code} (${machine.machine_name ?? "-"}) holds "${machine.toolRoomMachineCode}"`,
        ),
      )}`,
    );

  // Always written beside the source machine list, on every run (dry or
  // commit), so it can be reviewed before the mapping is applied.
  const reportPath = path.join(
    path.dirname(absolutePath),
    DEFAULT_REPORT_NAME,
  );

  const writtenReportPath = await writePendingReport({
    reportPath,
    absolutePath,
    sheetName: sheet.name,
    headerRow: header.headerRow,
    databaseName: `${mongoose.connection.name} @ ${mongoose.connection.host}`,
    summary: {
      rowsWithCodes,
      matched: alreadyCorrect.length + changes.size,
      alreadyCorrect: alreadyCorrect.length,
      toUpdate: changes.size,
      unmatchedActual: unmatched.length,
      ambiguousAssigned,
      ignoredDuplicates: ignored.length,
      duplicateAssignmentsCleared: clears.length,
      missingOldCode: missingOldCode.length,
      missingActualCode: missingActualCode.length,
    },
    pending,
    ignored,
    clears,
  });
  console.log(`\nPending-machines report written to: ${writtenReportPath}`);

  const pendingTextPath = path.join(
    path.dirname(absolutePath),
    DEFAULT_TEXT_NAME,
  );
  const writtenPendingTextPath = await writePendingText({
    filePath: pendingTextPath,
    pending,
  });
  console.log(
    `Two-column pending list written to: ${writtenPendingTextPath}`,
  );

  if (!commit) {
    console.log(
      "\nDRY RUN complete. Nothing was written to the database. Re-run with --commit to apply the mapping.",
    );
    await mongoose.disconnect();
    return;
  }

  if (!changes.size && !clears.length) {
    console.log("\nNothing to update or clear.");
    await mongoose.disconnect();
    return;
  }

  await Machine.bulkWrite(
    [
      ...[...changes.values()].map(({ machine, oldCode }) => ({
        updateOne: {
          filter: { _id: machine._id },
          update: { $set: { toolRoomMachineCode: oldCode } },
        },
      })),
      ...clears.map((machine) => ({
        updateOne: {
          filter: { _id: machine._id },
          update: { $unset: { toolRoomMachineCode: "" } },
        },
      })),
    ],
    { ordered: false },
  );

  console.log(
    `\nUpdated ${changes.size} machine(s) and cleared ${clears.length} duplicate assignment(s).`,
  );

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(`\nImport failed: ${error?.message ?? error}`);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
