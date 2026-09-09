const cloudinary = require('cloudinary').v2;
const fs = require('fs');
const path = require('path');
const os = require('os');
require('dotenv').config();

// Ensure cloudinary is configured (in case this module is loaded before server.js calls cloudinaryConnect)
if (!cloudinary.config().cloud_name) {
  cloudinary.config({
    cloud_name: process.env.CLOUD_NAME,
    api_key: process.env.API_KEY,
    api_secret: process.env.API_SECRET,
  });
}

exports.uploadImageToCloudinary = async (file, folder, height, quality, extraOptions = {}) => {
    try {
        const options = { folder };
        if (height) options.height = height;
        if (quality) options.quality = quality;
        
        options.resource_type = 'auto';
        
        // Merge extra options (like format: 'png')
        Object.assign(options, extraOptions);
        
        // Handle different file types
        if (file && file.tempFilePath) {
            // File object with tempFilePath (from express-fileupload)
            console.log('Uploading file from tempFilePath:', file.tempFilePath);
            return await cloudinary.uploader.upload(file.tempFilePath, options);
        } else if (Buffer.isBuffer(file)) {
            // Buffer (e.g., generated SVG) - upload as data URI
            console.log('Uploading Buffer as data URI');
            const base64 = file.toString('base64');
            const dataUri = `data:image/svg+xml;base64,${base64}`;
            return await cloudinary.uploader.upload(dataUri, { ...options, format: 'png' });
        } else if (typeof file === 'string') {
            // URL or data URI string
            return await cloudinary.uploader.upload(file, options);
        } else if (file && file.data) {
            // Object with data property (Buffer)
            const base64 = file.data.toString('base64');
            const dataUri = `data:image/svg+xml;base64,${base64}`;
            return await cloudinary.uploader.upload(dataUri, { ...options, format: 'png' });
        } else {
            throw new Error('Unsupported file type for upload');
        }
    }
    catch (error) {
        console.log("Error while uploading image");
        console.log(error);
    }
};

// Function to delete a resource by public ID
exports.deleteResourceFromCloudinary = async (url) => {
    if (!url) return;

    try {
        const result = await cloudinary.uploader.destroy(url);
        console.log(`Deleted resource with public ID: ${url}`);
        console.log('Delete Resourse result = ', result)
        return result;
    } catch (error) {
        console.error(`Error deleting resource with public ID ${url}:`, error);
        throw error;
    }
};