const { eventNames } = require("../../models/section");

const otpTemplate = (otp, name) => {
	return `<!DOCTYPE html>
	<html>
	
	<head>
		<meta charset="UTF-8">
		<title>OTP Verification Email</title>
		<style>
			body {
				background-color: #ffffff;
				font-family: Arial, sans-serif;
				font-size: 16px;
				line-height: 1.4;
				color: #333333;
				margin: 0;
				padding: 0;
			}
	
			.container {
				max-width: 600px;
				margin: 0 auto;
				padding: 20px;
				text-align: center;
			}
	
			.logo-container {
				margin-bottom: 20px;
				text-align: center;
			}

			.logo {
				max-width: 180px;
				height: auto;
				margin: 0 8px;
				vertical-align: middle;
			}
	
			.message {
				font-size: 18px;
				font-weight: bold;
				margin-bottom: 20px;
			}
	
			.body {
				font-size: 16px;
				margin-bottom: 20px;
			}
	
			.cta {
				display: inline-block;
				padding: 10px 20px;
				background-color: #FFD60A;
				color: #000000;
				text-decoration: none;
				border-radius: 5px;
				font-size: 16px;
				font-weight: bold;
				margin-top: 20px;
			}
	
			.support {
				font-size: 14px;
				color: #999999;
				margin-top: 20px;
			}
	
			.highlight {
				font-weight: bold;
			}
		</style>
	
	</head>
	
	<body>
		<div class="container">
			<div class="logo-container">
			<a href="https://www.northernwarriors.org"><img class="logo"
					src="https://files.catbox.moe/fizt4t.png" alt="Northern Warriors Logo"></a>
			<a href="https://www.northernwarriors.org"><img class="logo"
					src="https://files.catbox.moe/zghrdb.png" alt="Northern Warriors Academy"></a>
		</div>
			<div class="message">OTP Verification Email</div>
			<div class="body">
				<p>Dear ${name}</p>
				<p>Please use the following OTP (One-Time Password) to verify your identity:</p>
				<h2 class="highlight">${otp}</h2>
				<p>This OTP is valid for 10 minutes. If you did not request this verification, please disregard this email.</p>
			</div>
			<div class="support">If you have any questions or need assistance, please feel free to reach out to us at <a
					href="mailto:info@northernwarriors.com">info@northernwarriors.com</a>. We are here to help!</div>
		</div>
	</body>
	
	</html>`;
};
module.exports = otpTemplate;