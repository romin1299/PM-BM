const mongoose = require("mongoose");
const moment = require("moment-timezone");

const tryCatchHandler = require("../../errorHandler/tryCatchHandler");
const unparseJSONData = require("../../utils/unparseJSONData");
const {
  paginationRowLimit,
  buildRegexSearchFilter,
  partReceiveLeadTimeExpression,
} = require("../../utils/spareManagementUtils");

const Plant = require("../../model/plantSchema");
const Section = require("../../model/sectionSchema");
const SubSection = require("../../model/subSectionSchema");
const Cell = require("../../model/cellSchema");
const Line = require("../../model/lineSchema");
const Machine = require("../../model/machineSchema");
const RequestSheetOfSpare = require("../../model/requestSheetDataOfSpare");

/**
 * Everything the Order Tracking search looks through — the columns on screen
 * plus the hierarchy they sit under, so a search matches whatever the user can
 * see. Only string paths: a regex never matches a number.
 */
const orderTrackingSearchFields = [
  "requestSheetNo",
  "requestSheetStatus",
  "newOrReOrderRequest",
  "partRequestFor",
  "partQty",
  "newPartFor",
  "budget.budgetStatus",
  "requestSheetCreatedBy.tm_name",
  "plant.plant_name",
  "section.section_name",
  "subSection.subSection_name",
  "cell.cell_name",
  "line.line_name",
  "machine.machine_code",
  "machine.machine_name",
  "changeParts.partName",
  "changeParts.partModel",
  "changeParts.maker",
  "changeParts.supplierName",
  "changeParts.supplierCategory",
  "changeParts.standerOrManufacturingPart",
  "changeParts.normalOrUrgentPart",
];

/** `flagForTogglingFilter` -> hierarchy level and the field that names it. */
const hierarchyFilterDefinitions = {
  plant: { label: "Plant", model: Plant, nameField: "plant_name" },
  section: { label: "Section", model: Section, nameField: "section_name" },
  subSection: {
    label: "Sub-section",
    model: SubSection,
    nameField: "subSection_name",
  },
  cell: { label: "Product", model: Cell, nameField: "cell_name" },
  line: { label: "Line", model: Line, nameField: "line_name" },
  machine: {
    label: "Machine",
    model: Machine,
    nameField: "machine_code",
  },
};

/** Same labels the dashboard's pending-stage dropdown shows. */
const pendingStageLabels = {
  rsHODApprovalTimeStamp: "Internal Approval",
  rsToolroomApprovalTimeStamp: "PR Generation",
  rsPRAssignToAllBuyersTimeStamp: "PR Approval",
  rsPOIssueToVendorTimeStamp: "PO Made",
  rsPartReceiveTimeStamp: "Part Receipt",
};

const flagToHierarchyKey = {
  "based-on-plant": "plant",
  "based-on-section": "section",
  "based-on-subSection": "subSection",
  "based-on-cell": "cell",
  "based-on-line": "line",
  "based-on-machine": "machine",
};

exports.orderTrackingAggregationFilters = tryCatchHandler(
  async (req, res, next) => {
    /**
     * Collected under $and rather than assigned to $or. A sheet reaches this
     * dashboard once its budget is settled, and the search is a second, separate
     * condition — writing both to $or would have the later one replace the
     * former, letting sheets through that the budget rule excludes.
     */
    req.queryObj.$and = [
      {
        $or: [
          {
            "budget.budgetStatus": "OK",
          },
          {
            "budget.budgetStatus": "NG",
            "mtdHODApprovalIfBudgetIsNG.approvalStatus": "Accepted",
          },
        ],
      },
    ];

    if (req.query?.pendingStage && req.query?.pendingStage !== "All")
      req.queryObj[req.query?.pendingStage] = null;

    if (req.query?.partRequestFor && req.query?.partRequestFor !== "All")
      req.queryObj.partRequestFor = req.query?.partRequestFor;

    if (req.query?.search)
      req.queryObj.$and.push(
        buildRegexSearchFilter(req.query.search, orderTrackingSearchFields),
      );

    return next();
  },
);

exports.orderTrackingDashboardProjection = tryCatchHandler(
  async (req, res, next) => {
    let $project = {};

    const plant = await Plant.findOne({
      plant_id: req.rootUser?.plant_data?.split("-")?.[0],
    });

    if (Object.keys(plant?.leadTime)?.length > 0) {
      const generateTrackingValueProjection = (
        prev = "rsSubmittedTimeStamp",
        current = "rsHODApprovalTimeStamp",
        associatedLeadTime = plant?.leadTime?.orderRSSubmittedToHODApproval,
      ) => ({
        $cond: [
          {
            $gt: [`$${current}.inDate`, null],
          },
          {
            timeStamp: `$${current}.inString`,
            taskStatus: {
              $cond: [
                {
                  $lte: [
                    `$${current}.inDate`,
                    {
                      $dateAdd: {
                        startDate: `$${prev}.inDate`,
                        unit: "day",
                        amount: associatedLeadTime,
                      },
                    },
                  ],
                },
                "achieved",
                "delayedApproval",
              ],
            },
          },
          {
            $cond: [
              {
                $gt: [`$${prev}.inDate`, null],
              },
              {
                timeStamp: "",
                taskStatus: {
                  $cond: [
                    {
                      $lte: [
                        {
                          $dateAdd: {
                            startDate: `$${prev}.inDate`,
                            unit: "day",
                            amount: associatedLeadTime,
                          },
                        },
                        "$$NOW",
                      ],
                    },
                    "runningLate",
                    "assigned",
                  ],
                },
              },
              {
                timeStamp: "",
                taskStatus: null,
              },
            ],
          },
        ],
      });

      const isForUsePart = { $eq: ["$newPartFor", "For use"] };

      $project = {
        "changeParts._id": 1,
        "changeParts.masterId": 1,
        "changeParts.maker": 1,
        rsSubmitted: {
          timeStamp: `$rsSubmittedTimeStamp.inString`,
          taskStatus: "achieved",
        },
        rsHODApproval: generateTrackingValueProjection(),
        rsToolroomApproval: generateTrackingValueProjection(
          "rsHODApprovalTimeStamp",
          "rsToolroomApprovalTimeStamp",
          plant?.leadTime?.HODApprovalToToolRoomApproval,
        ),
        rsPRGeneration: generateTrackingValueProjection(
          "rsToolroomApprovalTimeStamp",
          "changeParts.rsPRGenerationTimeStamp",
          plant?.leadTime?.ToolroomApprovalToPRSubmittedByToolroomToPPD,
        ),
        rsPRAssignToAllBuyers: generateTrackingValueProjection(
          "changeParts.rsPRGenerationTimeStamp",
          "changeParts.rsPRAssignToAllBuyersTimeStamp",
          plant?.leadTime?.PRSubmittedByToolroomToPPDToPRAssignToAllBuyers,
        ),
        rsPOIssueToVendor: generateTrackingValueProjection(
          "changeParts.rsPRAssignToAllBuyersTimeStamp",
          "changeParts.rsPOIssueToVendorTimeStamp",
          plant?.leadTime?.PRAssignToAllBuyersToPOIssueToVendor,
        ),
        /**
         * Receipt is the one stage whose allowance depends on the part, not
         * only on the plant: an imported part is given the imported lead time
         * and every other part the local one. The expression falls back to the
         * single pre-split value, so unconfigured halves keep the old timing;
         * see partReceiveLeadTimeExpression.
         */
        rsPartReceive: generateTrackingValueProjection(
          "changeParts.rsPOIssueToVendorTimeStamp",
          "changeParts.rsPartReceiveTimeStamp",
          partReceiveLeadTimeExpression(plant?.leadTime),
        ),
        /**
         * A "For use" part is consumed on the machine, not taken into stock, so
         * it has no inspection stage: the receipt goes straight to MRN. Its
         * inspection cell carries no status (nothing to show, nothing to edit)
         * and MRN Issued is timed from the receipt instead, with the two
         * stages' allowances combined since the one step now spans both.
         */
        rsPartInspection: {
          $cond: [
            isForUsePart,
            { timeStamp: "", taskStatus: null },
            generateTrackingValueProjection(
              "changeParts.rsPartReceiveTimeStamp",
              "changeParts.rsPartInspectionTimeStamp",
              plant?.leadTime?.partReceiveToPartInspection,
            ),
          ],
        },
        rsMRNIssued: {
          $cond: [
            isForUsePart,
            generateTrackingValueProjection(
              "changeParts.rsPartReceiveTimeStamp",
              "changeParts.rsMRNIssuedTimeStamp",
              (plant?.leadTime?.partReceiveToPartInspection ?? 0) +
                (plant?.leadTime?.partInspectionToMRNIssued ?? 0),
            ),
            generateTrackingValueProjection(
              "changeParts.rsPartInspectionTimeStamp",
              "changeParts.rsMRNIssuedTimeStamp",
              plant?.leadTime?.partInspectionToMRNIssued,
            ),
          ],
        },
        rsMRNApproved: generateTrackingValueProjection(
          "changeParts.rsMRNIssuedTimeStamp",
          "changeParts.rsMRNApprovedTimeStamp",
          plant?.leadTime?.MRNIssuedToMRNApproved,
        ),
        canConfigureMaster: {
          $cond: [{ $eq: ["$newPartFor", "For stock in"] }, true, false],
        },
      };
    }

    req.$project = $project;
    return next();
  },
);

exports.getOKBudgetOrNGApprovedRequestSheets = tryCatchHandler(
  async (req, res, next) => {
    let $match = req.queryObj,
      otherPipeline = [],
      batchWiseSortPipeline = [];

    if (!req.isSpareSheetById) {
      otherPipeline = [{ $sort: { _id: -1 } }, { $limit: paginationRowLimit }];

      if (req.query.cursor)
        $match._id = { $lt: mongoose.Types.ObjectId(req.query.cursor) };

      batchWiseSortPipeline = [{ $sort: { "changeParts.batchId": -1 } }];
    }

    const tableData = await RequestSheetOfSpare.aggregate([
      {
        $match,
      },
      ...otherPipeline,
      {
        $unwind: "$changeParts",
      },
      ...batchWiseSortPipeline,
      {
        $project: {
          newOrReOrderRequest: 1,
          requestSheetNo: 1,
          cell: 1,
          line: 1,
          machine: 1,
          requestSheetStatus: 1,
          partQty: 1,
          newPartFor: 1,
          "budget.budgetStatus": 1,
          "changeParts.batchId": 1,
          "changeParts.partName": 1,
          "changeParts.partModel": 1,
          "changeParts.poNumber": 1,
          /**
           * Whether the part can move through ordering (batch, PR, PO, receipt…).
           * A stock-in part waits for its master, which is created only after
           * Tool Room approval; a "For use" part never gets a master — it is
           * consumed on the machine — so it is ready as soon as its approval
           * chain completes.
           */
          canTrack: {
            $or: [
              { $gt: ["$changeParts.masterId", null] },
              {
                $and: [
                  { $eq: ["$newPartFor", "For use"] },
                  { $eq: ["$requestSheetStatus", "Completed"] },
                ],
              },
            ],
          },
          ...req.$project,
        },
      },
    ]);

    if (tableData?.length <= 0)
      return res.status(400).json({
        message: "No spare sheets to display",
        showToast: true,
      });

    req.tableData = tableData;

    if (!req.isSpareSheetById) {
      req.otherResponse = {
        nextCursor: tableData.length
          ? tableData[tableData.length - 1]._id
          : null,
        hasMore: tableData.length >= paginationRowLimit,
      };
    }
    return next();
  },
);

exports.findOrderTrackingData = tryCatchHandler(async (req, res, next) => {
  return res.status(201).json({
    message: "Request-sheets get successfully",
    ...req.otherResponse,
    tableData: req.tableData,
  });
});

/**
 * L2 export: the dashboard's checkboxes select individual part rows, so a
 * selected export must be narrowed to those parts, not to the sheets that
 * contain them. The ids are kept aside and matched again after `$unwind`.
 */
exports.addOrderTrackingExportFilters = tryCatchHandler(
  async (req, res, next) => {
    if (
      req.query?.showOnlySelected === "true" ||
      req.query?.selectedPartIds
    ) {
      req.selectedPartIds = String(req.query?.selectedPartIds ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
    }

    return next();
  },
);

/**
 * The filters that produced this export, in the order a reader expects to see
 * them. They travel in the CSV itself so a downloaded file explains its own
 * scope; the hierarchy id is resolved to the name shown in the toolbar.
 */
exports.collectOrderTrackingExportFilters = tryCatchHandler(
  async (req, res, next) => {
    const filters = [];

    if (req.query?.selectedYear)
      filters.push({ label: "Year", value: req.query.selectedYear });

    const hierarchyKey =
      flagToHierarchyKey[req.query?.flagForTogglingFilter];
    if (req.query?.selectedValue && hierarchyKey) {
      const definition = hierarchyFilterDefinitions[hierarchyKey];
      let name = req.query.selectedValue;

      if (mongoose.Types.ObjectId.isValid(req.query.selectedValue)) {
        const document = await definition.model
          .findById(req.query.selectedValue, {
            [definition.nameField]: 1,
          })
          .lean();
        name = document?.[definition.nameField] ?? name;
      }

      filters.push({ label: definition.label, value: name });
    }

    if (req.query?.partRequestFor && req.query.partRequestFor !== "All")
      filters.push({
        label: "Department",
        value: req.query.partRequestFor,
      });

    if (req.query?.pendingStage && req.query.pendingStage !== "All")
      filters.push({
        label: "Pending Stage",
        value:
          pendingStageLabels[req.query.pendingStage] ??
          req.query.pendingStage,
      });

    if (req.query?.search)
      filters.push({ label: "Search", value: req.query.search });

    if (req.selectedPartIds)
      filters.push({
        label: "Selected Rows (L2)",
        value: req.selectedPartIds.length,
      });

    req.exportFilters = filters;
    return next();
  },
);

exports.getOrderTrackingExportData = tryCatchHandler(
  async (req, res, next) => {
    const tableData = await RequestSheetOfSpare.aggregate([
      { $match: req.queryObj },
      { $sort: { _id: -1 } },
      { $unwind: "$changeParts" },
      ...(req.selectedPartIds
        ? [
            {
              $match: {
                "changeParts._id": { $in: req.selectedPartIds },
              },
            },
          ]
        : []),
      { $sort: { "changeParts.batchId": -1 } },
      {
        $project: {
          newOrReOrderRequest: 1,
          requestSheetNo: 1,
          newPartFor: 1,
          cell: 1,
          line: 1,
          machine: 1,
          "changeParts.partName": 1,
          "changeParts.partModel": 1,
          "changeParts.maker": 1,
          "changeParts.poNumber": 1,
          ...req.$project,
        },
      },
      {
        $project: {
          _id: 0,
          "Order Type": { $ifNull: ["$newOrReOrderRequest", ""] },
          "Request No": { $ifNull: ["$requestSheetNo", ""] },
          Product: { $ifNull: ["$cell.cell_name", ""] },
          Maker: { $ifNull: ["$changeParts.maker", ""] },
          Line: { $ifNull: ["$line.line_name", ""] },
          "Machine No": { $ifNull: ["$machine.machine_code", ""] },
          "Part name": { $ifNull: ["$changeParts.partName", ""] },
          "Part model": { $ifNull: ["$changeParts.partModel", ""] },
          "Request Submitted": { $ifNull: ["$rsSubmitted.timeStamp", ""] },
          "Internal Approval": { $ifNull: ["$rsHODApproval.timeStamp", ""] },
          "Tool Room Approval": {
            $ifNull: ["$rsToolroomApproval.timeStamp", ""],
          },
          "PR Generation": { $ifNull: ["$rsPRGeneration.timeStamp", ""] },
          "PR Approval": { $ifNull: ["$rsPRAssignToAllBuyers.timeStamp", ""] },
          "PO Made": { $ifNull: ["$rsPOIssueToVendor.timeStamp", ""] },
          "PO Number": { $ifNull: ["$changeParts.poNumber", ""] },
          "Part Receipt": { $ifNull: ["$rsPartReceive.timeStamp", ""] },
          "Part Inspection": {
            $cond: [
              { $eq: ["$newPartFor", "For use"] },
              "N/A",
              { $ifNull: ["$rsPartInspection.timeStamp", ""] },
            ],
          },
          "MRN Issued": { $ifNull: ["$rsMRNIssued.timeStamp", ""] },
          "MRN Approved": { $ifNull: ["$rsMRNApproved.timeStamp", ""] },
        },
      },
    ]);

    if (!tableData?.length)
      return res.status(400).json({
        message: "No spare sheets to display",
        showToast: true,
      });

    req.tableData = tableData;
    return next();
  },
);

const csvCell = (value) =>
  `"${String(value ?? "").replace(/"/g, '""')}"`;

exports.exportOrderTrackingResponse = tryCatchHandler(
  async (req, res, next) => {
    const filters = req.exportFilters ?? [];
    const generatedAt = moment()
      .tz("Asia/Kolkata")
      .format("DD-MM-YYYY hh:mm A");

    /**
     * The file explains its own scope: the filters that were active are written
     * above the data, so a shared CSV cannot be mistaken for an unfiltered one.
     */
    const preamble = [
      csvCell("Order Tracking Summary"),
      `"Generated",${csvCell(generatedAt)}`,
      "",
      `"Filters Applied",`,
      ...filters.map(
        ({ label, value }) => `${csvCell(label)},${csvCell(value)}`,
      ),
      "",
    ];

    const tableData = `${preamble.join("\r\n")}\r\n${unparseJSONData(
      req.tableData,
    )}`;

    return res.status(201).json({
      message: "Order tracking sheets get successfully",
      tableData,
      fileName: `Order Tracking Summary_${moment()
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DD_HH-mm-ss")}.csv`,
    });
  },
);
