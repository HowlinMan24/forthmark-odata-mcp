// Start the SAP mock: npm run mock-sap  (PORT_MOCK_SAP, default 4004)
import { createSapMock, MOCK_SERVICE_PATH } from "./sapMock.js";

const port = Number(process.env.PORT_MOCK_SAP ?? process.env.PORT ?? 4004);
createSapMock().app.listen(port, () => {
  console.log(`SAP mock (made-up data) on http://localhost:${port}${MOCK_SERVICE_PATH}`);
  console.log(`Use SAP_BASE_URL=http://localhost:${port}/sap/opu/odata/sap`);
});
