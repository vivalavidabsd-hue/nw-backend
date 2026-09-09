const { uploadImageToCloudinary } = require('../utils/imageUploader');

/**
 * Generate an auto-thumbnail for a course
 * Creates a good-looking thumbnail with course info as SVG, then converts to PNG via Cloudinary
 */
async function generateCourseThumbnail(course) {
  try {
    const { courseName, whatYouWillLearn, instructor, courseType, price, category } = course;
    
    const width = 1024;
    const height = 576;
    
    // Course type colors
    const typeColors = {
      online: { bg: '#1e3a8a', accent: '#3b82f6' },
      offline: { bg: '#064e3b', accent: '#10b981' },
      hybrid: { bg: '#7c2d12', accent: '#f97316' }
    };
    
    const colors = typeColors[courseType] || typeColors.online;
    const categoryName = typeof category === 'object' ? category?.name : (category || 'General');
    const priceDisplay = price ? `₹${price}` : 'Free';
    const instructorName = instructor?.firstName 
      ? `${instructor.firstName} ${instructor.lastName || ''}`.trim() 
      : 'Instructor';
    
    const svg = `
      <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style="stop-color:${colors.bg};stop-opacity:1" />
            <stop offset="100%" style="stop-color:#0f172a;stop-opacity:1" />
          </linearGradient>
          <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" style="stop-color:${colors.accent};stop-opacity:1" />
            <stop offset="100%" style="stop-color:${colors.accent}dd;stop-opacity:1" />
          </linearGradient>
        </defs>
        
        <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
        
        <circle cx="800" cy="100" r="150" fill="${colors.accent}33" />
        <circle cx="200" cy="450" r="120" fill="${colors.accent}22" />
        
        <rect x="0" y="0" width="${width}" height="4" fill="url(#accentGrad)"/>
        
        <rect x="40" y="40" rx="8" width="180" height="44" fill="${colors.accent}" opacity="0.9"/>
        <text x="130" y="68" font-family="system-ui, sans-serif" font-size="16" font-weight="bold" fill="white" text-anchor="middle">
          ${escapeXml(courseType.charAt(0).toUpperCase() + courseType.slice(1))}
        </text>
        
        <rect x="40" y="100" rx="6" width="120" height="32" fill="white" opacity="0.15"/>
        <text x="100" y="121" font-family="system-ui, sans-serif" font-size="13" fill="white" text-anchor="middle">
          ${escapeXml(categoryName)}
        </text>
        
        <text x="${width/2}" y="200" font-family="system-ui, sans-serif" font-size="44" font-weight="bold" fill="white" text-anchor="middle">
          ${escapeXml(courseName?.substring(0, 40) || 'Course')}
        </text>
        
        <text x="${width/2}" y="260" font-family="system-ui, sans-serif" font-size="22" fill="${colors.accent}" text-anchor="middle">
          by ${escapeXml(instructorName)}
        </text>
        
        <rect x="${width/2 - 400}" y="290" width="800" height="140" rx="16" fill="white" opacity="0.1" stroke="${colors.accent}" stroke-width="2"/>
        <text x="${width/2}" y="320" font-family="system-ui, sans-serif" font-size="16" fill="white" text-anchor="middle" font-weight="bold">
          What You Will Learn
        </text>
        <text x="${width/2}" y="360" font-family="system-ui, sans-serif" font-size="14" fill="white" opacity="0.8" text-anchor="middle">
          ${escapeXml(whatYouWillLearn?.substring(0, 120) || 'Comprehensive course content')}
        </text>
        
        <rect x="${width/2 - 100}" y="440" width="200" height="50" rx="25" fill="${colors.accent}"/>
        <text x="${width/2}" y="471" font-family="system-ui, sans-serif" font-size="20" font-weight="bold" fill="white" text-anchor="middle">
          ${escapeXml(priceDisplay)}
        </text>
        
        <text x="${width/2}" y="530" font-family="system-ui, sans-serif" font-size="14" fill="white" opacity="0.6" text-anchor="middle">
          Northern Warriors - Professional Education Platform
        </text>
      </svg>
    `;
    
    const result = await uploadImageToCloudinary(
      Buffer.from(svg), 
      process.env.FOLDER_NAME,
      null,
      null,
      { format: 'png' }
    );
    return result.secure_url;
  } catch (error) {
    console.error('Thumbnail generation failed, using fallback:', error);
    // Return a simple fallback thumbnail URL
    return `https://api.qrserver.com/v1/create-qr-code/?size=1024x576&data=${encodeURIComponent(course.courseName || 'Course')}`;
  }
}

function escapeXml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

module.exports = { generateCourseThumbnail };
